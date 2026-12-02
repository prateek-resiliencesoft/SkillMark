import { NextResponse } from "next/server";
import { z } from "zod";
import { feedbackViaClient } from "@/lib/assistant/client";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FeedbackBody = z.object({
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
  messageId: z.string().uuid(),
  rating: z.union([z.literal(1), z.literal(-1)]),
  reason: z.string().max(500).optional(),
});

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const parsed = FeedbackBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid feedback payload" }, { status: 400 });
  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, { orgId: parsed.data.orgId, audience });
  if (auth instanceof NextResponse) return auth;

  const res = await feedbackViaClient(auth.caller, params.id, parsed.data.messageId, parsed.data.rating, parsed.data.reason);
  return NextResponse.json(res);
}
