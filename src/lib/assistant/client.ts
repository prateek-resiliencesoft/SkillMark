import "server-only";
import { getAssistantInternalSecret } from "./bridge-auth";
import { computeContextBudgetStatus } from "./context-budget";
import { buildUsageStep, recordAiRun } from "@/lib/ai/usage-recorder";
import { confirmPendingAction, runAssistantGraph, runCompactionPass } from "./graph";
import { indexOrgDocument } from "./knowledge";
import { getAssistantStore } from "./store";
import { executeAssistantTool } from "./tool-executor";
import type { SessionUser } from "@/lib/auth-session";
import type {
  AssistantAttachment,
  AssistantCallerContext,
  AssistantPageContext,
  AssistantSseEvent,
  MemoryScope,
  ProviderCandidate,
} from "./types";

export function assistantServiceUrl(): string | null {
  const url = process.env.ASSISTANT_SERVICE_URL?.trim();
  return url ? url.replace(/\/+$/, "") : null;
}

function appCallbackUrl(): string {
  const explicit = process.env.RESILIENCESOFT_INTERVIEW_AI_INTERNAL_URL?.trim();
  if (explicit) return `${explicit.replace(/\/+$/, "")}/api/assistant/internal/tool-run`;
  const port = process.env.PORT || "3000";
  return `http://127.0.0.1:${port}/api/assistant/internal/tool-run`;
}

async function callSidecarJson<T>(path: string, body: unknown): Promise<T> {
  const base = assistantServiceUrl()!;
  const secret = getAssistantInternalSecret() || "";
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-assistant-secret": secret,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text || "{}") as Record<string, unknown>;
  } catch {
    json = { error: text };
  }
  if (!res.ok) {
    throw new Error(String(json.error || `Assistant sidecar HTTP ${res.status}`));
  }
  return json as T;
}

export async function proxyOrRunChatStream(opts: {
  caller: AssistantCallerContext;
  user: SessionUser;
  page: AssistantPageContext;
  threadId?: string | null;
  userMessage: string;
  selectedProvider?: string | null;
  selectedModel?: string | null;
  forceCompact?: boolean;
  attachments?: AssistantAttachment[];
  candidates: ProviderCandidate[];
  signal?: AbortSignal;
}): Promise<ReadableStream<Uint8Array>> {
  const remote = assistantServiceUrl();
  if (remote) {
    const secret = getAssistantInternalSecret() || "";
    const upstream = await fetch(`${remote}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-assistant-secret": secret,
      },
      body: JSON.stringify({
        caller: opts.caller,
        page: opts.page,
        threadId: opts.threadId ?? null,
        userMessage: opts.userMessage,
        selectedProvider: opts.selectedProvider,
        selectedModel: opts.selectedModel,
        forceCompact: opts.forceCompact,
        attachments: opts.attachments ?? [],
        candidates: opts.candidates,
        appToolUrl: appCallbackUrl(),
      }),
      signal: opts.signal,
    });
    if (!upstream.ok || !upstream.body) {
      throw new Error(`Assistant sidecar unavailable (HTTP ${upstream.status})`);
    }
    return upstream.body;
  }

  // Embedded local dev / test fallback when ASSISTANT_SERVICE_URL is unset.
  const store = getAssistantStore();
  let thread = opts.threadId
    ? store.getThread(opts.threadId, opts.caller.userId, opts.caller.orgId, opts.caller.audience)
    : null;
  if (!thread) {
    thread = store.createThread({
      userId: opts.caller.userId,
      orgId: opts.caller.orgId,
      audience: opts.caller.audience,
      selectedProvider: (opts.selectedProvider as never) ?? null,
      selectedModel: opts.selectedModel ?? null,
    });
  } else if (opts.selectedProvider !== undefined || opts.selectedModel !== undefined) {
    store.updateThreadModel(thread.id, opts.caller.userId, (opts.selectedProvider as never) ?? null, opts.selectedModel ?? null);
    thread = store.getThread(thread.id, opts.caller.userId, opts.caller.orgId, opts.caller.audience)!;
  }

  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (ev: AssistantSseEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      };
      emit({ type: "thread", thread });
      // SSE comment frames keep proxies/browsers from dropping the stream while a slow model call is in flight.
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          clearInterval(heartbeat);
        }
      }, 10_000);
      try {
        await runAssistantGraph({
          store,
          thread,
          caller: opts.caller,
          page: opts.page,
          userMessage: opts.userMessage,
          attachments: opts.attachments,
          candidates: opts.candidates,
          forceCompact: opts.forceCompact,
          signal: opts.signal,
          emit,
          executeRemoteTool: async (name, args) => executeAssistantTool(opts.caller, name, args, opts.user),
          recordUsage: async (u) => {
            await recordAiRun({
              organizationId: u.organizationId,
              flow: "assistant",
              userId: u.userId,
              subject: { type: "assistant_thread", id: u.threadId },
              status: u.status,
              steps: u.steps,
              tokens: u.tokens,
              error: u.error ?? null,
              startedAt: u.startedAt,
              endedAt: u.endedAt,
            });
          },
        });
      } catch (err) {
        emit({ type: "error", error: err instanceof Error ? err.message : "Assistant error" });
      } finally {
        clearInterval(heartbeat);
        controller.close();
      }
    },
  });
}

export async function confirmActionViaClient(opts: {
  caller: AssistantCallerContext;
  user: SessionUser;
  actionId: string;
  decision: "approve" | "cancel";
}) {
  if (assistantServiceUrl()) {
    return callSidecarJson("/v1/confirm", {
      caller: opts.caller,
      actionId: opts.actionId,
      decision: opts.decision,
      appToolUrl: appCallbackUrl(),
    });
  }
  const store = getAssistantStore();
  return confirmPendingAction({
    store,
    actionId: opts.actionId,
    decision: opts.decision,
    caller: opts.caller,
    executeRemoteTool: async (name, args) => executeAssistantTool(opts.caller, name, args, opts.user),
  });
}

export async function listThreadsViaClient(caller: AssistantCallerContext) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/threads/list", { caller });
  return { threads: getAssistantStore().listThreads(caller.userId, caller.orgId, caller.audience) };
}

export async function getThreadViaClient(caller: AssistantCallerContext, threadId: string) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/threads/get", { caller, threadId });
  const store = getAssistantStore();
  const thread = store.getThread(threadId, caller.userId, caller.orgId, caller.audience);
  if (!thread) return null;
  const messages = store.listMessages(thread.id, { includeCompacted: true });
  return {
    thread,
    messages,
    budget: computeContextBudgetStatus(thread, messages.filter((m) => !m.isCompacted), 800),
  };
}

export async function patchThreadViaClient(
  caller: AssistantCallerContext,
  threadId: string,
  patch: { title?: string; selectedProvider?: string | null; selectedModel?: string | null },
) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/threads/patch", { caller, threadId, ...patch });
  const store = getAssistantStore();
  const thread = store.getThread(threadId, caller.userId, caller.orgId, caller.audience);
  if (!thread) return null;
  if (patch.selectedProvider !== undefined || patch.selectedModel !== undefined) {
    store.updateThreadModel(threadId, caller.userId, (patch.selectedProvider as never) ?? null, patch.selectedModel ?? null);
  }
  if (patch.title) store.updateThreadTitle(threadId, caller.userId, patch.title);
  return { thread: store.getThread(threadId, caller.userId, caller.orgId, caller.audience) };
}

export async function deleteThreadViaClient(caller: AssistantCallerContext, threadId: string) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/threads/delete", { caller, threadId });
  return { ok: getAssistantStore().deleteThread(threadId, caller.userId) };
}

export async function compactThreadViaClient(
  caller: AssistantCallerContext,
  threadId: string,
  candidates: ProviderCandidate[],
  reset = false,
) {
  if (assistantServiceUrl()) {
    return callSidecarJson("/v1/threads/compact", {
      caller,
      threadId,
      candidates,
      reset,
      appToolUrl: appCallbackUrl(),
    });
  }
  const store = getAssistantStore();
  const thread = store.getThread(threadId, caller.userId, caller.orgId, caller.audience);
  if (!thread) return null;
  if (reset) {
    store.resetThreadContext(thread.id, caller.userId);
    const updated = store.getThread(thread.id, caller.userId, caller.orgId, caller.audience)!;
    return { reset: true, thread: updated, budget: computeContextBudgetStatus(updated, [], 800) };
  }
  const startedAt = new Date().toISOString();
  const comp = await runCompactionPass({ store, thread, candidates });
  if (comp.compacted && comp.tokens > 0 && caller.orgId && comp.providerUsed && comp.modelUsed) {
    await recordAiRun({
      organizationId: caller.orgId,
      flow: "assistant",
      userId: caller.userId,
      subject: { type: "assistant_thread", id: thread.id },
      status: "done",
      steps: [
        buildUsageStep({
          id: "compact_context#1",
          node: "compact_context",
          label: "Assistant compaction",
          provider: comp.providerUsed,
          model: comp.modelUsed,
          keyTier: comp.keyTier ?? "paid",
          promptTokens: comp.promptTokens,
          completionTokens: comp.completionTokens,
          totalTokens: comp.tokens,
        }),
      ],
      tokens: comp.tokens,
      startedAt,
      endedAt: new Date().toISOString(),
    }).catch(() => undefined);
  }
  const active = store.listMessages(comp.thread.id, { includeCompacted: false });
  return {
    compacted: comp.compacted,
    count: comp.count,
    thread: comp.thread,
    budget: computeContextBudgetStatus(comp.thread, active, 800),
  };
}

export async function feedbackViaClient(
  caller: AssistantCallerContext,
  threadId: string,
  messageId: string,
  rating: 1 | -1,
  reason?: string,
) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/threads/feedback", { caller, threadId, messageId, rating, reason });
  const store = getAssistantStore();
  const thread = store.getThread(threadId, caller.userId, caller.orgId, caller.audience);
  if (!thread) return { ok: false };
  return { ok: store.setMessageFeedback(thread.id, messageId, rating, reason ?? null) };
}

export async function memoriesListViaClient(caller: AssistantCallerContext) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/memories/list", { caller });
  return { memories: getAssistantStore().listMemories({ orgId: caller.orgId, userId: caller.userId }) };
}

export async function memoriesSaveViaClient(
  caller: AssistantCallerContext,
  input: { fact: string; scope?: MemoryScope; category?: string; pinned?: boolean },
) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/memories/save", { caller, ...input });
  const scope: MemoryScope = input.scope === "user" || !caller.orgId ? "user" : "org";
  return {
    memory: getAssistantStore().saveMemory({
      orgId: scope === "org" ? caller.orgId : null,
      userId: caller.userId,
      scope,
      category: input.category ?? "preference",
      fact: input.fact,
      pinned: input.pinned,
    }),
  };
}

export async function memoriesDeleteViaClient(caller: AssistantCallerContext, memoryId: string) {
  if (assistantServiceUrl()) return callSidecarJson("/v1/memories/delete", { caller, memoryId });
  return { ok: getAssistantStore().deleteMemory(memoryId, { orgId: caller.orgId, userId: caller.userId }) };
}

export async function indexUploadedCvViaClient(opts: {
  id: string;
  organizationId: string;
  projectId: string | null;
  title: string;
  url: string;
  content: string;
  contentHash: string;
  candidates: ProviderCandidate[];
}) {
  if (assistantServiceUrl()) {
    await callSidecarJson("/v1/knowledge/index-doc", { ...opts, appToolUrl: appCallbackUrl() }).catch(() => undefined);
    return;
  }
  const startedAt = new Date().toISOString();
  await indexOrgDocument(getAssistantStore(), opts, opts.candidates, async (u) => {
    await recordAiRun({
      organizationId: opts.organizationId,
      flow: "assistant",
      subject: { type: "knowledge_doc", id: opts.id },
      status: "done",
      steps: [
        buildUsageStep({
          id: "embed_doc#1",
          node: "embed_doc",
          label: "Knowledge document embedding",
          provider: u.provider,
          model: u.model,
          keyTier: u.keyTier,
          promptTokens: u.promptTokens,
          totalTokens: u.totalTokens,
        }),
      ],
      tokens: u.totalTokens,
      startedAt,
      endedAt: new Date().toISOString(),
    });
  }).catch(() => undefined);
}
