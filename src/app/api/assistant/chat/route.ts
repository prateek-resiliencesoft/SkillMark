import { NextResponse } from "next/server";
import { z } from "zod";
import { AI_PROVIDER_IDS } from "@/lib/ai/credentials";
import { proxyOrRunChatStream } from "@/lib/assistant/client";
import { assistantAudienceFromQuery, authorizeAssistantRequest } from "@/lib/assistant/http-auth";
import { resolveAssistantCandidates } from "@/lib/assistant/tool-executor";
import type { AssistantAttachment, AssistantPageContext } from "@/lib/assistant/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const ChatBody = z.object({
  threadId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1).max(16_000),
  orgId: z.string().uuid().nullable().optional(),
  audience: z.enum(["org", "admin"]).optional(),
  selectedProvider: z.enum(AI_PROVIDER_IDS).nullable().optional(),
  selectedModel: z.string().trim().max(120).nullable().optional(),
  forceCompact: z.boolean().optional(),
  page: z.object({
    pathname: z.string().max(400),
    orgName: z.string().max(160).optional(),
    orgPlan: z.string().max(60).optional(),
    orgRole: z.string().max(60).optional(),
    projectId: z.string().max(80).optional(),
    projectName: z.string().max(160).optional(),
    interviewId: z.string().max(80).optional(),
    batchId: z.string().max(80).optional(),
    sessionId: z.string().max(80).optional(),
    roundTwoId: z.string().max(80).optional(),
    formId: z.string().max(80).optional(),
    adminOrgId: z.string().max(80).optional(),
    recentErrors: z.array(z.string().max(300)).max(5).optional(),
  }),
  attachments: z.array(z.any()).max(25).optional(),
});

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const parsed = ChatBody.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid chat payload" }, { status: 400 });
  }

  const audience = assistantAudienceFromQuery(parsed.data.audience);
  const auth = await authorizeAssistantRequest(req, {
    orgId: parsed.data.orgId,
    audience,
    rateMax: 30,
  });
  if (auth instanceof NextResponse) return auth;

  const candidates = await resolveAssistantCandidates(auth.caller.orgId, audience);
  if (!candidates.length) {
    return NextResponse.json(
      { error: "No AI provider keys configured. Add a Groq, Gemini, OpenAI, or Anthropic key under AI Settings first." },
      { status: 412 },
    );
  }

  const page: AssistantPageContext = {
    ...parsed.data.page,
    audience,
    orgId: auth.caller.orgId ?? undefined,
    orgPlan: auth.caller.orgPlan ?? parsed.data.page.orgPlan,
    orgRole: auth.caller.orgRole ?? parsed.data.page.orgRole,
  };

  try {
    const stream = await proxyOrRunChatStream({
      caller: auth.caller,
      user: auth.user,
      page,
      threadId: parsed.data.threadId ?? null,
      userMessage: parsed.data.message,
      selectedProvider: parsed.data.selectedProvider,
      selectedModel: parsed.data.selectedModel,
      forceCompact: parsed.data.forceCompact,
      attachments: (parsed.data.attachments ?? []) as AssistantAttachment[],
      candidates,
      signal: req.signal,
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Assistant error";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
