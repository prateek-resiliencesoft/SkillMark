import { NextResponse } from "next/server";
import { z } from "zod";
import { compactThreadViaClient } from "@/lib/assistant/client";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";
import { resolveAssistantCandidates } from "@/lib/assistant/tool-executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CompactBody = z.object({
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
  reset: z.boolean().optional(),
});

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const parsed = CompactBody.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, { orgId: parsed.data.orgId, audience });
  if (auth instanceof NextResponse) return auth;

  const candidates = parsed.data.reset
    ? []
    : await resolveAssistantCandidates(auth.caller.orgId, audience);
  const res = await compactThreadViaClient(auth.caller, params.id, candidates, Boolean(parsed.data.reset));
  if (!res) return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  return NextResponse.json(res);
}
