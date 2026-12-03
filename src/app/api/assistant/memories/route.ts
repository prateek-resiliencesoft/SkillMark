import { NextResponse } from "next/server";
import { z } from "zod";
import { memoriesDeleteViaClient, memoriesListViaClient, memoriesSaveViaClient } from "@/lib/assistant/client";
import { validateMemoryFact } from "@/lib/assistant/guardrails";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const audience = assistantAudienceFromQuery(url.searchParams.get("audience"));
  const auth = await authorizeAssistantRequest(req, { orgId: url.searchParams.get("orgId"), audience });
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await memoriesListViaClient(auth.caller));
}

const SaveMemoryBody = z.object({
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
  fact: z.string().trim().min(3).max(300),
  scope: z.enum(["org", "user"]).optional(),
  category: z.string().trim().max(40).optional(),
  pinned: z.boolean().optional(),
});

export async function POST(req: Request) {
  const parsed = SaveMemoryBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid memory payload" }, { status: 400 });
  const guard = validateMemoryFact(parsed.data.fact);
  if (!guard.ok) return NextResponse.json({ error: guard.reason }, { status: 400 });
  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, { orgId: parsed.data.orgId, audience });
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await memoriesSaveViaClient(auth.caller, { ...parsed.data, fact: guard.sanitized }));
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const audience = assistantAudienceFromQuery(url.searchParams.get("audience"));
  const memoryId = url.searchParams.get("memoryId");
  if (!memoryId) return NextResponse.json({ error: "Missing memoryId" }, { status: 400 });
  const auth = await authorizeAssistantRequest(req, { orgId: url.searchParams.get("orgId"), audience });
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await memoriesDeleteViaClient(auth.caller, memoryId));
}
