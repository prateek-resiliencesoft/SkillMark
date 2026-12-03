import "dotenv/config";
import http from "node:http";
import { startLangfuseTracing } from "@/lib/ai/otel";
import { createLogger } from "@/lib/logger";
import { signBridgePayload, verifyAssistantInternalHeader } from "@/lib/assistant/bridge-auth";
import { computeContextBudgetStatus } from "@/lib/assistant/context-budget";
import { confirmPendingAction, runAssistantGraph, runCompactionPass, type AssistantUsageRecordPayload, type RemoteToolExecutor } from "@/lib/assistant/graph";
import { indexOrgDocument } from "@/lib/assistant/knowledge";
import { getAssistantStore } from "@/lib/assistant/store";
import type {
  AssistantAttachment,
  AssistantAudience,
  AssistantCallerContext,
  AssistantPageContext,
  AssistantSseEvent,
  MemoryScope,
  ProviderCandidate,
} from "@/lib/assistant/types";

const log = createLogger("assistant-service");
const HOST = process.env.ASSISTANT_HOST || "0.0.0.0";
const PORT = Number(process.env.ASSISTANT_PORT || 8090);

startLangfuseTracing();
const store = getAssistantStore();

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const ch of req) {
    const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch);
    total += b.length;
    if (total > 10 * 1024 * 1024) throw new Error("Request body too large");
    chunks.push(b);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(raw || "{}") as T;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body);
}

function singleStepUsagePayload(opts: {
  organizationId: string;
  userId?: string | null;
  threadId: string;
  subjectType?: "assistant_thread" | "knowledge_doc";
  node: string;
  label: string;
  provider: string;
  model: string;
  keyTier?: "free" | "paid";
  promptTokens?: number;
  completionTokens?: number;
  totalTokens: number;
  startedAt: string;
}): AssistantUsageRecordPayload {
  const prompt = Math.max(0, Math.round(opts.promptTokens ?? 0));
  const completion = Math.max(0, Math.round(opts.completionTokens ?? 0));
  const total = Math.max(0, Math.round(opts.totalTokens || prompt + completion));
  const tier = opts.keyTier ?? "paid";
  return {
    organizationId: opts.organizationId,
    ...(opts.userId ? { userId: opts.userId } : {}),
    threadId: opts.threadId,
    ...(opts.subjectType ? { subjectType: opts.subjectType } : {}),
    steps: [
      {
        id: `${opts.node}#1`,
        node: opts.node,
        label: opts.label,
        status: "done",
        startedAt: Date.parse(opts.startedAt) || Date.now(),
        tokens: total,
        promptTokens: prompt,
        completionTokens: completion,
        paidPromptTokens: tier === "paid" ? prompt : 0,
        paidCompletionTokens: tier === "paid" ? completion : 0,
        freePromptTokens: tier === "free" ? prompt : 0,
        freeCompletionTokens: tier === "free" ? completion : 0,
        models: [opts.model],
        providers: [opts.provider],
      },
    ],
    tokens: total,
    status: "done",
    startedAt: opts.startedAt,
    endedAt: new Date().toISOString(),
  };
}

function createHttpUsageRecorder(appToolUrl: string) {
  const aiRunUrl = appToolUrl.replace(/\/tool-run(?:\?.*)?$/, "/ai-run");
  return async (usage: AssistantUsageRecordPayload) => {
    const payload = JSON.stringify(usage);
    const ts = String(Date.now());
    const secret = process.env.ASSISTANT_INTERNAL_SECRET?.trim() || "";
    const sig = signBridgePayload(payload, ts);
    await fetch(aiRunUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-assistant-secret": secret,
        "x-assistant-ts": ts,
        "x-assistant-sig": sig,
      },
      body: payload,
      signal: AbortSignal.timeout(10_000),
    }).catch((err) => {
      log.warn("Could not post assistant AI usage:", err instanceof Error ? err.message : String(err));
    });
  };
}

function createHttpToolExecutor(
  appToolUrl: string,
  caller: AssistantCallerContext,
  threadId: string,
): RemoteToolExecutor {
  return async (toolName, args, traceId) => {
    const payload = JSON.stringify({ caller, threadId, toolName, args, traceId });
    const ts = String(Date.now());
    const secret = process.env.ASSISTANT_INTERNAL_SECRET?.trim() || "";
    const sig = signBridgePayload(payload, ts);
    const r = await fetch(appToolUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-assistant-secret": secret,
        "x-assistant-ts": ts,
        "x-assistant-sig": sig,
      },
      body: payload,
      signal: AbortSignal.timeout(90_000),
    });
    const text = await r.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { raw: text };
    }
    if (!r.ok) {
      throw new Error(String(parsed.error || `Tool bridge HTTP ${r.status}`));
    }
    return parsed;
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  if (req.method === "GET" && url.pathname === "/healthz") {
    return sendJson(res, 200, { ok: true, service: "resiliencesoft-interview-ai-assistant" });
  }

  if (!verifyAssistantInternalHeader(req.headers["x-assistant-secret"] as string | null)) {
    return sendJson(res, 401, { error: "Unauthorized" });
  }

  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  try {
    const body = await readJson<Record<string, unknown>>(req);
    const defaultBridge = `${(process.env.RESILIENCESOFT_INTERVIEW_AI_APP_URL || "http://app:3000").replace(/\/+$/, "")}/api/assistant/internal/tool-run`;

    if (url.pathname === "/v1/chat/stream") {
      const caller = body.caller as AssistantCallerContext;
      const page = body.page as AssistantPageContext;
      const userMessage = String(body.userMessage ?? "");
      const threadId = typeof body.threadId === "string" ? body.threadId : null;
      const selectedProvider = (body.selectedProvider as AssistantCallerContext["audience"] | null) ?? null;
      const selectedModel = typeof body.selectedModel === "string" ? body.selectedModel : null;
      const candidates = (body.candidates as ProviderCandidate[]) ?? [];
      const attachments = (body.attachments as AssistantAttachment[]) ?? [];
      const appToolUrl = typeof body.appToolUrl === "string" && body.appToolUrl ? body.appToolUrl : defaultBridge;

      let thread = threadId ? store.getThread(threadId, caller.userId, caller.orgId, caller.audience) : null;
      if (!thread) {
        thread = store.createThread({
          userId: caller.userId,
          orgId: caller.orgId,
          audience: caller.audience,
          selectedProvider: selectedProvider as never,
          selectedModel,
        });
      } else if (selectedProvider !== undefined || selectedModel !== undefined) {
        store.updateThreadModel(thread.id, caller.userId, selectedProvider as never, selectedModel);
        thread = store.getThread(thread.id, caller.userId, caller.orgId, caller.audience)!;
      }

      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });

      const sendEvent = (ev: AssistantSseEvent) => {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      };
      sendEvent({ type: "thread", thread });

      const ac = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) ac.abort();
      });
      const heartbeat = setInterval(() => res.write(": ping\n\n"), 10_000);

      try {
        await runAssistantGraph({
          store,
          thread,
          caller,
          page,
          userMessage,
          attachments,
          candidates,
          forceCompact: Boolean(body.forceCompact),
          signal: ac.signal,
          emit: sendEvent,
          executeRemoteTool: createHttpToolExecutor(appToolUrl, caller, thread.id),
          recordUsage: createHttpUsageRecorder(appToolUrl),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Assistant run failed";
        sendEvent({ type: "error", error: msg });
      } finally {
        clearInterval(heartbeat);
      }
      return res.end();
    }

    if (url.pathname === "/v1/confirm") {
      const caller = body.caller as AssistantCallerContext;
      const actionId = String(body.actionId ?? "");
      const decision = body.decision === "cancel" ? "cancel" : "approve";
      const appToolUrl = typeof body.appToolUrl === "string" && body.appToolUrl ? body.appToolUrl : defaultBridge;
      const existing = store.getPendingAction(actionId);
      const result = await confirmPendingAction({
        store,
        actionId,
        decision,
        caller,
        executeRemoteTool: createHttpToolExecutor(appToolUrl, caller, existing?.threadId ?? ""),
      });
      return sendJson(res, 200, result);
    }

    if (url.pathname === "/v1/threads/list") {
      const caller = body.caller as AssistantCallerContext;
      return sendJson(res, 200, { threads: store.listThreads(caller.userId, caller.orgId, caller.audience) });
    }

    if (url.pathname === "/v1/threads/get") {
      const caller = body.caller as AssistantCallerContext;
      const threadId = String(body.threadId ?? "");
      const thread = store.getThread(threadId, caller.userId, caller.orgId, caller.audience);
      if (!thread) return sendJson(res, 404, { error: "Thread not found" });
      const messages = store.listMessages(thread.id, { includeCompacted: true });
      const active = messages.filter((m) => !m.isCompacted);
      return sendJson(res, 200, {
        thread,
        messages,
        budget: computeContextBudgetStatus(thread, active, 800),
      });
    }

    if (url.pathname === "/v1/threads/create") {
      const caller = body.caller as AssistantCallerContext;
      const thread = store.createThread({
        userId: caller.userId,
        orgId: caller.orgId,
        audience: caller.audience,
        title: typeof body.title === "string" ? body.title : undefined,
        selectedProvider: (body.selectedProvider as never) ?? null,
        selectedModel: typeof body.selectedModel === "string" ? body.selectedModel : null,
      });
      return sendJson(res, 200, { thread });
    }

    if (url.pathname === "/v1/threads/patch") {
      const caller = body.caller as AssistantCallerContext;
      const threadId = String(body.threadId ?? "");
      const thread = store.getThread(threadId, caller.userId, caller.orgId, caller.audience);
      if (!thread) return sendJson(res, 404, { error: "Thread not found" });
      if (body.selectedProvider !== undefined || body.selectedModel !== undefined) {
        store.updateThreadModel(thread.id, caller.userId, (body.selectedProvider as never) ?? null, typeof body.selectedModel === "string" ? body.selectedModel : null);
      }
      if (typeof body.title === "string") store.updateThreadTitle(thread.id, caller.userId, body.title);
      return sendJson(res, 200, { thread: store.getThread(thread.id, caller.userId, caller.orgId, caller.audience) });
    }

    if (url.pathname === "/v1/threads/delete") {
      const caller = body.caller as AssistantCallerContext;
      const ok = store.deleteThread(String(body.threadId ?? ""), caller.userId);
      return sendJson(res, ok ? 200 : 404, { ok });
    }

    if (url.pathname === "/v1/threads/compact") {
      const caller = body.caller as AssistantCallerContext;
      const thread = store.getThread(String(body.threadId ?? ""), caller.userId, caller.orgId, caller.audience);
      if (!thread) return sendJson(res, 404, { error: "Thread not found" });
      if (body.reset === true) {
        store.resetThreadContext(thread.id, caller.userId);
        const updated = store.getThread(thread.id, caller.userId, caller.orgId, caller.audience)!;
        return sendJson(res, 200, {
          reset: true,
          thread: updated,
          budget: computeContextBudgetStatus(updated, [], 800),
        });
      }
      const startedAt = new Date().toISOString();
      const resComp = await runCompactionPass({
        store,
        thread,
        candidates: (body.candidates as ProviderCandidate[]) ?? [],
      });
      const appToolUrl = typeof body.appToolUrl === "string" && body.appToolUrl ? body.appToolUrl : defaultBridge;
      if (resComp.compacted && resComp.tokens > 0 && caller.orgId && resComp.providerUsed && resComp.modelUsed) {
        await createHttpUsageRecorder(appToolUrl)(
          singleStepUsagePayload({
            organizationId: caller.orgId,
            userId: caller.userId,
            threadId: thread.id,
            node: "compact_context",
            label: "Assistant compaction",
            provider: resComp.providerUsed,
            model: resComp.modelUsed,
            keyTier: resComp.keyTier,
            promptTokens: resComp.promptTokens,
            completionTokens: resComp.completionTokens,
            totalTokens: resComp.tokens,
            startedAt,
          }),
        );
      }
      const active = store.listMessages(resComp.thread.id, { includeCompacted: false });
      return sendJson(res, 200, {
        compacted: resComp.compacted,
        count: resComp.count,
        thread: resComp.thread,
        budget: computeContextBudgetStatus(resComp.thread, active, 800),
      });
    }

    if (url.pathname === "/v1/threads/feedback") {
      const caller = body.caller as AssistantCallerContext;
      const thread = store.getThread(String(body.threadId ?? ""), caller.userId, caller.orgId, caller.audience);
      if (!thread) return sendJson(res, 404, { error: "Thread not found" });
      const rating = body.rating === 1 ? 1 : -1;
      const ok = store.setMessageFeedback(thread.id, String(body.messageId ?? ""), rating, typeof body.reason === "string" ? body.reason : null);
      return sendJson(res, 200, { ok });
    }

    if (url.pathname === "/v1/memories/list") {
      const caller = body.caller as AssistantCallerContext;
      return sendJson(res, 200, { memories: store.listMemories({ orgId: caller.orgId, userId: caller.userId }) });
    }

    if (url.pathname === "/v1/memories/save") {
      const caller = body.caller as AssistantCallerContext;
      const scope: MemoryScope = body.scope === "user" || !caller.orgId ? "user" : "org";
      const memory = store.saveMemory({
        orgId: scope === "org" ? caller.orgId : null,
        userId: caller.userId,
        scope,
        category: String(body.category ?? "preference"),
        fact: String(body.fact ?? ""),
        pinned: Boolean(body.pinned),
      });
      return sendJson(res, 200, { memory });
    }

    if (url.pathname === "/v1/memories/delete") {
      const caller = body.caller as AssistantCallerContext;
      const ok = store.deleteMemory(String(body.memoryId ?? ""), { orgId: caller.orgId, userId: caller.userId });
      return sendJson(res, 200, { ok });
    }

    if (url.pathname === "/v1/knowledge/index-doc") {
      const orgId = typeof body.organizationId === "string" ? body.organizationId : "";
      const docId = String(body.id ?? "");
      const appToolUrl = typeof body.appToolUrl === "string" && body.appToolUrl ? body.appToolUrl : defaultBridge;
      const startedAt = new Date().toISOString();
      await indexOrgDocument(
        store,
        {
          id: docId,
          organizationId: orgId,
          projectId: typeof body.projectId === "string" ? body.projectId : null,
          title: String(body.title),
          url: String(body.url),
          content: String(body.content),
          contentHash: String(body.contentHash),
        },
        (body.candidates as ProviderCandidate[]) ?? [],
        orgId
          ? async (u) => {
              await createHttpUsageRecorder(appToolUrl)(
                singleStepUsagePayload({
                  organizationId: orgId,
                  threadId: docId,
                  subjectType: "knowledge_doc",
                  node: "embed_doc",
                  label: "Knowledge document embedding",
                  provider: u.provider,
                  model: u.model,
                  keyTier: u.keyTier,
                  promptTokens: u.promptTokens,
                  totalTokens: u.totalTokens,
                  startedAt,
                }),
              );
            }
          : undefined,
      );
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === "/v1/audit/list") {
      const audience = body.audience === "admin" ? ("admin" as AssistantAudience) : ("org" as AssistantAudience);
      const orgId = audience === "admin" ? null : (typeof body.orgId === "string" ? body.orgId : null);
      return sendJson(res, 200, { audits: store.listToolAudits(orgId, 40) });
    }

    return sendJson(res, 404, { error: "Unknown route" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error("sidecar request failed:", msg);
    return sendJson(res, 500, { error: msg });
  }
});

server.listen(PORT, HOST, () => {
  log.info(`ResilienceSoft Interview AI Assistant sidecar listening on http://${HOST}:${PORT}`);
});
