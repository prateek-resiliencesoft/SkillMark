import { NextResponse } from "next/server";
import { z } from "zod";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";
import { deleteThreadViaClient, getThreadViaClient, patchThreadViaClient } from "@/lib/assistant/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const url = new URL(req.url);
  const audience = assistantAudienceFromQuery(url.searchParams.get("audience"));
  const auth = await authorizeAssistantRequest(req, { orgId: url.searchParams.get("orgId"), audience });
  if (auth instanceof NextResponse) return auth;

  const res = await getThreadViaClient(auth.caller, params.id);
  if (!res) return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  return NextResponse.json(res);
}

const PatchBody = z.object({
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
  title: z.string().trim().max(120).optional(),
  selectedProvider: z.string().nullable().optional(),
  selectedModel: z.string().nullable().optional(),
});

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const parsed = PatchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, { orgId: parsed.data.orgId, audience });
  if (auth instanceof NextResponse) return auth;

  const res = await patchThreadViaClient(auth.caller, params.id, {
    title: parsed.data.title,
    selectedProvider: parsed.data.selectedProvider,
    selectedModel: parsed.data.selectedModel,
  });
  if (!res) return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  return NextResponse.json(res);
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const url = new URL(req.url);
  const audience = assistantAudienceFromQuery(url.searchParams.get("audience"));
  const auth = await authorizeAssistantRequest(req, { orgId: url.searchParams.get("orgId"), audience });
  if (auth instanceof NextResponse) return auth;

  const res = await deleteThreadViaClient(auth.caller, params.id);
  return NextResponse.json(res);
}
