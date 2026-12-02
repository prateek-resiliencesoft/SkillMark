import { NextResponse } from "next/server";
import { z } from "zod";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";
import { listThreadsViaClient } from "@/lib/assistant/client";
import { getAssistantStore } from "@/lib/assistant/store";
import { assistantServiceUrl } from "@/lib/assistant/client";
import { getAssistantInternalSecret } from "@/lib/assistant/bridge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const audience = assistantAudienceFromQuery(url.searchParams.get("audience"));
  const auth = await authorizeAssistantRequest(req, { orgId: url.searchParams.get("orgId"), audience });
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await listThreadsViaClient(auth.caller));
}

const CreateThread = z.object({
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
  title: z.string().trim().max(120).optional(),
  selectedProvider: z.string().nullable().optional(),
  selectedModel: z.string().nullable().optional(),
});

export async function POST(req: Request) {
  const parsed = CreateThread.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, { orgId: parsed.data.orgId, audience });
  if (auth instanceof NextResponse) return auth;

  const remote = assistantServiceUrl();
  if (remote) {
    const r = await fetch(`${remote}/v1/threads/create`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-assistant-secret": getAssistantInternalSecret() || "" },
      body: JSON.stringify({ caller: auth.caller, ...parsed.data }),
    });
    return NextResponse.json(await r.json(), { status: r.status });
  }

  const thread = getAssistantStore().createThread({
    userId: auth.caller.userId,
    orgId: auth.caller.orgId,
    audience: auth.caller.audience,
    title: parsed.data.title,
    selectedProvider: (parsed.data.selectedProvider as never) ?? null,
    selectedModel: parsed.data.selectedModel ?? null,
  });
  return NextResponse.json({ thread });
}
