import OpenAI from "openai";
import { isAbortError, budgetSignal } from "@/lib/ai/fail-fast";
import { AI_AUTH_FAILED, AI_QUOTA_EXHAUSTED, isAuthError, isQuotaError } from "@/lib/ai/key-chain";
import { geminiAcceptsTemperature, geminiModelChain, isModelRejection } from "@/lib/ai/gemini-models";
import { unwrappingFetch } from "@/lib/ai/providers/compatible";
import { parseLooseJsonObject } from "@/lib/ai/resume-parse";
import { extractThinking, normalizeTokenUsage } from "@/lib/ai/tracing";
import { startObservation } from "@langfuse/tracing";
import type { AiProviderId, ProviderCandidate } from "./types";

const BASE_URLS: Record<Exclude<AiProviderId, "anthropic">, string | undefined> = {
  openai: undefined,
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
  nvidia: "https://integrate.api.nvidia.com/v1",
  groq: "https://api.groq.com/openai/v1",
  custom: undefined,
};

export interface AdapterToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AdapterToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type AdapterMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AdapterToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface TurnRequest {
  system: string;
  messages: AdapterMessage[];
  tools: AdapterToolDef[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
  onThinking?: (delta: string) => void;
}

export interface ProviderInvokeResult {
  text: string;
  thinking?: string;
  toolCalls: AdapterToolCall[];
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
}

export interface TurnResult extends ProviderInvokeResult {
  providerUsed: AiProviderId;
  modelUsed: string;
  keyTier: "free" | "paid";
  failoverUsed: boolean;
  attempts: number;
}

export interface TurnAdapterDeps {
  invokeProvider?: (candidate: ProviderCandidate, req: TurnRequest) => Promise<ProviderInvokeResult>;
}

export function buildProviderOrder(
  chain: ProviderCandidate[],
  preferredProvider?: AiProviderId | null,
  preferredModel?: string | null,
): ProviderCandidate[] {
  if (!preferredProvider) return [...chain];
  const matching = chain.filter((c) => c.provider === preferredProvider);
  const rest = chain.filter((c) => c.provider !== preferredProvider);
  if (matching.length > 0) {
    const pinned = matching.map((c, idx) =>
      idx === 0 && preferredModel?.trim() ? { ...c, model: preferredModel.trim() } : c,
    );
    return [...pinned, ...rest];
  }
  return [...chain];
}

export function parseJsonToolEnvelope(raw: string): { text: string; toolCalls: AdapterToolCall[] } | null {
  const obj = parseLooseJsonObject(raw);
  if (!obj) return null;
  const arr = Array.isArray(obj.tool_calls)
    ? obj.tool_calls
    : typeof obj.tool === "string"
      ? [{ name: obj.tool, arguments: obj.arguments ?? obj.args ?? {} }]
      : null;
  if (!arr || !arr.length) return null;
  const toolCalls: AdapterToolCall[] = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i] as Record<string, unknown>;
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (!name) continue;
    const rawArgs = item.arguments ?? item.args ?? {};
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
    toolCalls.push({ id: `json_tc_${Date.now()}_${i}`, name, args });
  }
  if (!toolCalls.length) return null;
  const text = typeof obj.message === "string" ? obj.message : "";
  return { text, toolCalls };
}

class EmptyModelResponseError extends Error {
  readonly status = 502;
  readonly emptyResult: ProviderInvokeResult;
  constructor(provider: string, model: string, emptyResult: ProviderInvokeResult) {
    super(`${provider} ${model} returned an empty response`);
    this.emptyResult = emptyResult;
  }
}

function isTimeoutLike(err: unknown): boolean {
  if (isAbortError(err)) return true;
  const e = err as { status?: number; name?: string; message?: string } | null;
  if (e?.status === 408 || e?.status === 504) return true;
  if (e?.name === "APIConnectionTimeoutError" || e?.name === "APIConnectionError") return true;
  return /timed?\s*out|timeout|ETIMEDOUT/i.test(e?.message ?? "");
}

function shouldFailoverCandidate(err: unknown): boolean {
  if (err instanceof EmptyModelResponseError) return true;
  if (isQuotaError(err) || isAuthError(err) || isTimeoutLike(err)) return true;
  const e = err as { status?: number; name?: string; message?: string };
  if (e?.status && [400, 401, 403, 404, 408, 410, 429, 500, 502, 503, 504].includes(e.status)) {
    return true;
  }
  const msg = e?.message ?? "";
  return /rate limit|quota|timed?\s*out|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|not found|retired|unsupported/i.test(msg);
}

function stripThinkBlocks(raw: string): { clean: string; thinking: string } {
  const thinking = extractThinking(raw);
  const clean = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "").trim();
  return { clean, thinking };
}

function createThinkStreamFilter(onToken?: (delta: string) => void) {
  let inThink = false;
  let pending = "";
  const emitVisible = (s: string) => {
    if (s) onToken?.(s);
  };
  return {
    push(chunk: string) {
      let rest = pending + chunk;
      pending = "";
      while (rest.length > 0) {
        if (inThink) {
          const end = rest.search(/<\/think>/i);
          if (end >= 0) {
            inThink = false;
            rest = rest.slice(end + "</think>".length);
            continue;
          }
          const lt = rest.lastIndexOf("<");
          if (lt >= 0 && rest.length - lt < "</think>".length && "</think>".startsWith(rest.slice(lt).toLowerCase())) {
            pending = rest.slice(lt);
          }
          return;
        }
        const start = rest.search(/<think>/i);
        if (start >= 0) {
          emitVisible(rest.slice(0, start));
          inThink = true;
          rest = rest.slice(start + "<think>".length);
          continue;
        }
        const lt = rest.lastIndexOf("<");
        if (lt >= 0 && rest.length - lt < "<think>".length && "<think>".startsWith(rest.slice(lt).toLowerCase())) {
          emitVisible(rest.slice(0, lt));
          pending = rest.slice(lt);
          return;
        }
        emitVisible(rest);
        return;
      }
    },
    flush() {
      if (!inThink && pending) emitVisible(pending);
      pending = "";
    },
  };
}

function isToolUnsupportedError(err: unknown): boolean {
  const e = err as { status?: number; message?: string };
  if (e?.status !== 400 && e?.status !== 422) return false;
  return /tool|function|schema|unsupported/i.test(e?.message ?? "");
}

/** Gemini overloaded/unavailable (503/429/timeout): another Flash model on the same key often still works. */
function isGeminiTransient(err: unknown): boolean {
  if (err instanceof EmptyModelResponseError || isTimeoutLike(err)) return true;
  const e = err as { status?: number; message?: string };
  if (e?.status && [408, 429, 500, 502, 503, 504].includes(e.status)) return true;
  return /high demand|overloaded|unavailable|timed?\s*out|ECONNRESET|ETIMEDOUT|fetch failed/i.test(e?.message ?? "");
}

/** Models that just failed transiently are tried last for a while, so one overloaded model doesn't cost every turn a timeout. */
const RECENT_FAILURE_MS = 90_000;
const recentGeminiFailures = new Map<string, number>();

function orderGeminiChain(chain: string[]): string[] {
  const now = Date.now();
  const bad = (m: string) => now - (recentGeminiFailures.get(m) ?? 0) < RECENT_FAILURE_MS;
  return [...chain.filter((m) => !bad(m)), ...chain.filter(bad)];
}

async function invokeOpenAiCompat(
  candidate: ProviderCandidate,
  req: TurnRequest,
): Promise<ProviderInvokeResult> {
  if (candidate.provider !== "gemini") return invokeOpenAiCompatOnce(candidate, req);
  const chain = orderGeminiChain(geminiModelChain(candidate.model));
  let lastErr: unknown;
  for (const model of chain) {
    try {
      const res = await invokeOpenAiCompatOnce({ ...candidate, model }, req);
      recentGeminiFailures.delete(model);
      return res;
    } catch (err) {
      lastErr = err;
      if (req.signal?.aborted || !(isGeminiTransient(err) || isModelRejection(err))) throw err;
      recentGeminiFailures.set(model, Date.now());
    }
  }
  throw lastErr;
}

/** No bytes for this long = the model is hung/overloaded; give up on it and fail over instead of waiting out the full timeout. */
const FIRST_CHUNK_TIMEOUT_MS = 25_000;
const IDLE_CHUNK_TIMEOUT_MS = 30_000;
const STREAM_TOTAL_TIMEOUT_MS = 90_000;
const FALLBACK_CALL_TIMEOUT_MS = 60_000;

/** Gemini 2.5+/3+ think by default, which makes simple chat turns slow. Tool routing and summaries don't need deep reasoning. */
function geminiReasoningEffort(model: string): { reasoning_effort: "low" } | Record<string, never> {
  return /^gemini-(2\.5|[3-9])/i.test(model) ? { reasoning_effort: "low" } : {};
}

async function invokeOpenAiCompatOnce(
  candidate: ProviderCandidate,
  req: TurnRequest,
): Promise<ProviderInvokeResult> {
  const baseURL = candidate.baseUrl || BASE_URLS[candidate.provider as Exclude<AiProviderId, "anthropic">];
  const client = new OpenAI({
    apiKey: candidate.apiKey || "ollama",
    baseURL,
    timeout: STREAM_TOTAL_TIMEOUT_MS,
    maxRetries: 0,
    ...(candidate.provider === "gemini" ? { fetch: unwrappingFetch } : {}),
  });

  const apiMessages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: req.system },
    ...req.messages.map((m): OpenAI.Chat.ChatCompletionMessageParam => {
      if (m.role === "user") return { role: "user", content: m.content };
      if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
      return {
        role: "assistant",
        content: m.content || null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((tc) => ({
                id: tc.id,
                type: "function" as const,
                function: { name: tc.name, arguments: JSON.stringify(tc.args) },
              })),
            }
          : {}),
      };
    }),
  ];

  const tools: OpenAI.Chat.ChatCompletionTool[] | undefined = req.tools.length
    ? req.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }))
    : undefined;

  const ac = new AbortController();
  const onUserAbort = () => ac.abort();
  req.signal?.addEventListener("abort", onUserAbort, { once: true });
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const armStall = (ms: number) => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      ac.abort();
    }, ms);
  };
  armStall(FIRST_CHUNK_TIMEOUT_MS);

  try {
    const stream = await client.chat.completions.create(
      {
        model: candidate.model,
        messages: apiMessages,
        ...(candidate.provider === "gemini" ? geminiReasoningEffort(candidate.model) : {}),
        ...(tools ? { tools, tool_choice: "auto" as const } : {}),
        ...(candidate.provider !== "gemini" || geminiAcceptsTemperature(candidate.model)
          ? { temperature: req.temperature ?? 0.3 }
          : {}),
        max_tokens: req.maxTokens ?? 2_048,
        stream: true,
        ...(candidate.provider === "openai" || candidate.provider === "groq"
          ? { stream_options: { include_usage: true } }
          : {}),
      },
      { signal: ac.signal },
    );

    let fullText = "";
    let reasoningAcc = "";
    const thinkFilter = createThinkStreamFilter(req.onToken);
    const tcAcc = new Map<number, { id: string; name: string; argStr: string }>();
    let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    for await (const chunk of stream) {
      armStall(IDLE_CHUNK_TIMEOUT_MS);
      const choice = chunk.choices?.[0];
      const delta = choice?.delta as
        | (NonNullable<typeof choice>["delta"] & { reasoning?: string; reasoning_content?: string })
        | undefined;
      if (delta?.content) {
        fullText += delta.content;
        thinkFilter.push(delta.content);
      }
      const rDelta = delta?.reasoning ?? delta?.reasoning_content;
      if (typeof rDelta === "string" && rDelta) {
        reasoningAcc += rDelta;
      }
      if (delta?.tool_calls?.length) {
        for (const tc of delta.tool_calls) {
          const cur = tcAcc.get(tc.index) ?? { id: tc.id || `tc_${tc.index}`, name: "", argStr: "" };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (tc.function?.arguments) cur.argStr += tc.function.arguments;
          tcAcc.set(tc.index, cur);
        }
      }
      if (chunk.usage) {
        usage = normalizeTokenUsage({
          promptTokens: chunk.usage.prompt_tokens ?? 0,
          completionTokens: chunk.usage.completion_tokens ?? 0,
          totalTokens: chunk.usage.total_tokens ?? 0,
        });
      }
    }
    thinkFilter.flush();

    const toolCalls: AdapterToolCall[] = Array.from(tcAcc.values())
      .filter((t) => t.name.trim())
      .map((t) => {
        let args: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(t.argStr || "{}");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
        } catch {
          args = {};
        }
        return { id: t.id, name: t.name.trim(), args };
      });

    const { clean, thinking: tagThinking } = stripThinkBlocks(fullText);
    const thinking = [reasoningAcc.trim(), tagThinking].filter(Boolean).join("\n\n");
    if (thinking) req.onThinking?.(thinking);
    if (!usage.totalTokens) {
      const estOut = Math.ceil((fullText.length + reasoningAcc.length + JSON.stringify(toolCalls).length) / 4);
      const estIn = Math.ceil((req.system.length + JSON.stringify(req.messages).length) / 4);
      usage = { promptTokens: estIn, completionTokens: estOut, totalTokens: estIn + estOut };
    }

    // Also inspect JSON tool envelope if model emitted JSON tool call cleanly without native tool_calls.
    if (!toolCalls.length && req.tools.length) {
      const env = parseJsonToolEnvelope(clean);
      if (env) return { text: env.text, thinking, toolCalls: env.toolCalls, usage };
    }

    if (!clean.trim() && !toolCalls.length) {
      throw new EmptyModelResponseError(candidate.provider, candidate.model, { text: "", thinking, toolCalls: [], usage });
    }

    return { text: clean, thinking, toolCalls, usage };
  } catch (err) {
    if ((stalled || isTimeoutLike(err)) && !req.signal?.aborted) {
      const timeoutErr = new Error(`${candidate.provider} ${candidate.model} timed out (no response)`) as Error & { status?: number };
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    if (req.tools.length && isToolUnsupportedError(err)) {
      return invokeJsonToolFallback(client, candidate.model, req);
    }
    throw err;
  } finally {
    clearTimeout(stallTimer);
    req.signal?.removeEventListener("abort", onUserAbort);
  }
}

async function invokeJsonToolFallback(
  client: OpenAI,
  model: string,
  req: TurnRequest,
): Promise<ProviderInvokeResult> {
  const toolSpec = req.tools
    .map((t) => `- ${t.name}: ${t.description} | schema=${JSON.stringify(t.parameters)}`)
    .join("\n");
  const sig = budgetSignal(FALLBACK_CALL_TIMEOUT_MS, req.signal);
  const res = await client.chat.completions
    .create(
      {
        model,
        messages: [
          {
            role: "system",
            content: `${req.system}\n\nAvailable tools (if calling any, respond ONLY with JSON {"tool_calls":[{"name":"...","arguments":{...}}]}):\n${toolSpec}`,
          },
          ...req.messages.map((m) => ({
            role: m.role === "tool" ? ("user" as const) : (m.role as "user" | "assistant"),
            content: m.role === "tool" ? `[Tool ${m.name} output]: ${m.content}` : m.content,
          })),
        ],
        temperature: req.temperature ?? 0.2,
        max_tokens: req.maxTokens ?? 2_048,
      },
      { signal: sig },
    )
    .catch((err) => {
      if (isTimeoutLike(err) && !req.signal?.aborted) {
        const timeoutErr = new Error(`${model} timed out`) as Error & { status?: number };
        timeoutErr.status = 408;
        throw timeoutErr;
      }
      throw err;
    });
  const raw = res.choices?.[0]?.message?.content ?? "";
  const { clean, thinking } = stripThinkBlocks(raw);
  const env = parseJsonToolEnvelope(clean);
  const usage = normalizeTokenUsage({
    promptTokens: res.usage?.prompt_tokens ?? 0,
    completionTokens: res.usage?.completion_tokens ?? 0,
    totalTokens: res.usage?.total_tokens ?? 0,
  });
  if (env) return { text: env.text, thinking, toolCalls: env.toolCalls, usage };
  if (clean) req.onToken?.(clean);
  return { text: clean, thinking, toolCalls: [], usage };
}

async function invokeAnthropic(
  candidate: ProviderCandidate,
  req: TurnRequest,
): Promise<ProviderInvokeResult> {
  const messages = req.messages.map((m) => {
    if (m.role === "user") return { role: "user", content: m.content };
    if (m.role === "tool") {
      return {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }],
      };
    }
    const blocks: Record<string, unknown>[] = [];
    if (m.content) blocks.push({ type: "text", text: m.content });
    for (const tc of m.toolCalls ?? []) {
      blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.args });
    }
    return { role: "assistant", content: blocks.length ? blocks : "" };
  });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": candidate.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: candidate.model,
      system: req.system,
      messages,
      max_tokens: req.maxTokens ?? 2_048,
      temperature: req.temperature ?? 0.3,
      ...(req.tools.length
        ? {
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
          }
        : {}),
    }),
    signal: budgetSignal(FALLBACK_CALL_TIMEOUT_MS, req.signal),
  }).catch((err) => {
    if (isTimeoutLike(err) && !req.signal?.aborted) {
      const timeoutErr = new Error(`anthropic ${candidate.model} timed out`) as Error & { status?: number };
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(`Anthropic HTTP ${res.status}: ${body.slice(0, 240)}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const data = (await res.json()) as {
    content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const texts: string[] = [];
  const toolCalls: AdapterToolCall[] = [];
  for (const b of data.content ?? []) {
    if (b.type === "text" && b.text) texts.push(b.text);
    if (b.type === "tool_use" && b.name) {
      toolCalls.push({
        id: b.id || `ant_${Date.now()}`,
        name: b.name,
        args: b.input ?? {},
      });
    }
  }
  const text = texts.join("\n").trim();
  if (text && !toolCalls.length) req.onToken?.(text);
  const promptTokens = data.usage?.input_tokens ?? 0;
  const completionTokens = data.usage?.output_tokens ?? 0;
  return {
    text,
    toolCalls,
    usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
  };
}

export async function runToolCapableTurn(
  candidates: ProviderCandidate[],
  req: TurnRequest,
  deps?: TurnAdapterDeps,
): Promise<TurnResult> {
  if (!candidates.length) {
    const err = new Error("No AI provider keys configured for this workspace or platform.") as Error & { code?: string };
    err.code = AI_AUTH_FAILED;
    throw err;
  }

  const invoke = deps?.invokeProvider ?? ((c: ProviderCandidate, r: TurnRequest) =>
    c.provider === "anthropic" ? invokeAnthropic(c, r) : invokeOpenAiCompat(c, r));

  let lastErr: unknown;
  let lastEmpty: { candidate: ProviderCandidate; result: ProviderInvokeResult; index: number } | null = null;
  let allQuota = true;
  let allAuth = true;
  let allTimeout = true;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const obs = startObservation(
      "assistant.llm",
      {
        model: c.model,
        metadata: { provider: c.provider, keyIndex: c.keyIndex, keyTier: c.keyTier, failover: i > 0 },
      },
      { asType: "generation" },
    );

    try {
      const result = await invoke(c, req);
      if (!result.text.trim() && !result.toolCalls.length) {
        throw new EmptyModelResponseError(c.provider, c.model, result);
      }
      obs.update({
        output: result.text || `[${result.toolCalls.length} tool call(s)]`,
        usageDetails: {
          input: result.usage.promptTokens,
          output: result.usage.completionTokens,
          total: result.usage.totalTokens,
        },
      });
      obs.end();
      return {
        ...result,
        providerUsed: c.provider,
        modelUsed: c.model,
        keyTier: c.keyTier,
        failoverUsed: i > 0,
        attempts: i + 1,
      };
    } catch (err) {
      obs.update({ level: "ERROR", statusMessage: err instanceof Error ? err.message : String(err) });
      obs.end();
      if (err instanceof EmptyModelResponseError) {
        lastEmpty = { candidate: c, result: err.emptyResult, index: i };
      }
      lastErr = err;
      if (!isQuotaError(err)) allQuota = false;
      if (!isAuthError(err)) allAuth = false;
      if (!isTimeoutLike(err)) allTimeout = false;
      if (req.signal?.aborted || !shouldFailoverCandidate(err)) {
        throw err;
      }
    }
  }

  if (lastErr instanceof EmptyModelResponseError) {
    return {
      ...lastErr.emptyResult,
      providerUsed: lastEmpty!.candidate.provider,
      modelUsed: lastEmpty!.candidate.model,
      keyTier: lastEmpty!.candidate.keyTier,
      failoverUsed: lastEmpty!.index > 0,
      attempts: candidates.length,
    };
  }

  if (allTimeout) {
    const timeoutErr = new Error(
      "All configured AI models timed out before responding. Please try again or pick a faster model.",
    ) as Error & { status?: number; code?: string };
    timeoutErr.status = 504;
    timeoutErr.code = "TIMEOUT";
    throw timeoutErr;
  }

  const wrapped = (lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "All AI providers failed"))) as Error & {
    code?: string;
  };
  if (allQuota) wrapped.code = AI_QUOTA_EXHAUSTED;
  else if (allAuth) wrapped.code = AI_AUTH_FAILED;
  throw wrapped;
}
