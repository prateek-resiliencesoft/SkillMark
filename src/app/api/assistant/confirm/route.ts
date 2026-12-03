import { NextResponse } from "next/server";
import { z } from "zod";
import { confirmActionViaClient } from "@/lib/assistant/client";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const ConfirmBody = z.object({
  actionId: z.string().uuid(),
  decision: z.enum(["approve", "cancel"]),
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
});

export async function POST(req: Request) {
  const parsed = ConfirmBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid confirmation request" }, { status: 400 });
  }

  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, {
    orgId: parsed.data.orgId,
    audience,
    rateMax: 30,
  });
  if (auth instanceof NextResponse) return auth;

  try {
    const res = await confirmActionViaClient({
      caller: auth.caller,
      user: auth.user,
      actionId: parsed.data.actionId,
      decision: parsed.data.decision,
    });
    return NextResponse.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Confirmation failed";
    return NextResponse.json({ error: msg }, { status: /forbidden|permission/i.test(msg) ? 403 : 400 });
  }
}
