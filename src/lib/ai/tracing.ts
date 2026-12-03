/**
 * LLM observability.
 *
 * - Langfuse (self-hosted, OpenTelemetry): every provider attempt becomes a
 *   `generation` observation nested under whatever graph node / flow span is
 *   active. No-ops when LANGFUSE_* keys are unset or no tracer is registered.
 * - Step usage: calls made inside a reasoning step (see graph/runtime.ts) add
 *   their tokens and any `<think>` text to that step for the in-app timeline.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { startObservation } from "@langfuse/tracing";
import { ROOT_CONTEXT, context } from "@opentelemetry/api";
import type { GenerationParams, LLMMessage, LLMResponse } from "./types";

/** Set while a traced flow (graph/runtime.ts runGraph) is running. */
export const flowScope = new AsyncLocalStorage<{ flow: string }>();

export interface StepUsage {
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  /** Tokens from keys marked paid (or env). Used for ₹ cost. */
  paidPromptTokens: number;
  paidCompletionTokens: number;
  /** Tokens from keys marked free — usage shown, cost ₹0. */
  freePromptTokens: number;
  freeCompletionTokens: number;
  calls: number;
  thinking: string[];
  models: Set<string>;
  providers?: Set<string>;
}

export const stepUsage = new AsyncLocalStorage<StepUsage>();

export function tracingEnabled(): boolean {
  return !!(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY);
}

/** Skip prompt/output capture (metadata, timing and usage are still sent). */
function captureContent(): boolean {
  return process.env.LANGFUSE_CAPTURE_CONTENT !== "false";
}

const THINK_RE = /<think>([\s\S]*?)(?:<\/think>|$)/gi;

/** Reasoning text some models (MiniMax, Kimi, DeepSeek-style) emit inside `<think>` tags. */
export function extractThinking(text: string): string {
  const parts: string[] = [];
  for (const m of text.matchAll(THINK_RE)) if (m[1].trim()) parts.push(m[1].trim());
  return parts.join("\n\n");
}

const MAX_THINKING_CHARS = 6_000;

/**
 * Normalizes provider token counts so hidden reasoning/thinking tokens
 * (included in totalTokens by Gemini/o-series endpoints) are accounted for in
 * completionTokens rather than becoming an unattributed remainder later.
 */
export function normalizeTokenUsage(
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null,
): { promptTokens: number; completionTokens: number; totalTokens: number } {
  const promptTokens = Math.max(0, usage?.promptTokens ?? 0);
  const rawCompletion = Math.max(0, usage?.completionTokens ?? 0);
  const totalTokens = Math.max(promptTokens + rawCompletion, usage?.totalTokens ?? 0);
  const completionTokens = Math.max(rawCompletion, totalTokens - promptTokens);
  return { promptTokens, completionTokens, totalTokens };
}

function noteUsage(
  provider: string | undefined,
  model: string | undefined,
  usage: { promptTokens: number; completionTokens: number; totalTokens: number },
  content: string,
  keyTier: "free" | "paid" = "paid",
) {
  const s = stepUsage.getStore();
  if (!s) return;
  s.calls++;
  const { promptTokens: prompt, completionTokens: completion, totalTokens: total } = normalizeTokenUsage(usage);
  s.promptTokens += prompt;
  s.completionTokens += completion;
  s.tokens += total;
  if (keyTier === "free") {
    s.freePromptTokens += prompt;
    s.freeCompletionTokens += completion;
  } else {
    s.paidPromptTokens += prompt;
    s.paidCompletionTokens += completion;
  }
  if (model) s.models.add(model);
  if (provider) {
    s.providers ??= new Set();
    s.providers.add(provider);
  }
  const t = extractThinking(content);
  if (t) {
    const used = s.thinking.reduce((n, x) => n + x.length, 0);
    if (used < MAX_THINKING_CHARS) s.thinking.push(t.slice(0, MAX_THINKING_CHARS - used));
  }
}

/** Inline images are replaced so traces stay small. */
function traceMessages(messages: LLMMessage[]): unknown {
  if (!captureContent()) return undefined;
  return messages.map((m) => ({
    role: m.role,
    content:
      typeof m.content === "string"
        ? m.content
        : m.content.map((p) => (p.type === "text" ? p.text : "[image]")).join("\n"),
  }));
}

interface CallMeta {
  provider: string;
  source: string;
  keyIndex: number;
  /** free = no ₹ cost in Usage; paid (default) = billable. */
  keyTier?: "free" | "paid";
  model?: string;
  attempt: number;
  onUsage?: (usage: { promptTokens: number; completionTokens: number; totalTokens: number }) => void;
}

function startGeneration(meta: CallMeta, params: GenerationParams, stream: boolean) {
  if (!tracingEnabled()) return null;
  // Outside a flow the active span is Next's request span, which Langfuse doesn't export:
  // start a fresh trace instead of hanging off a parent that never arrives.
  if (!flowScope.getStore()) return context.with(ROOT_CONTEXT, () => observe(meta, params, stream));
  return observe(meta, params, stream);
}

function observe(meta: CallMeta, params: GenerationParams, stream: boolean) {
  return startObservation(
    `llm:${meta.provider}`,
    {
      model: meta.model,
      input: traceMessages(params.messages),
      modelParameters: {
        ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
        ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
        ...(params.jsonMode ? { jsonMode: "true" } : {}),
        stream: stream ? "true" : "false",
      },
      metadata: {
        provider: meta.provider,
        keySource: meta.source,
        keySlot: meta.keyIndex + 1,
        keyTier: meta.keyTier ?? "paid",
        attempt: meta.attempt,
      },
    },
    { asType: "generation" },
  );
}

function failGeneration(gen: ReturnType<typeof startGeneration>, err: unknown) {
  if (!gen) return;
  gen.update({ level: "ERROR", statusMessage: (err instanceof Error ? err.message : String(err)).slice(0, 500) });
  gen.end();
}

/** Rough token estimate when a stream or provider omits usage counts. */
const estimateTokens = (chars: number) => Math.ceil(chars / 4);

function countMessageChars(messages: LLMMessage[]): number {
  return messages.reduce((total, m) => {
    if (typeof m.content === "string") return total + m.content.length;
    return total + m.content.reduce((n, p) => n + (p.type === "text" ? p.text.length : 1024), 0);
  }, 0);
}

export async function tracedGenerate(
  meta: CallMeta,
  params: GenerationParams,
  call: () => Promise<LLMResponse>,
): Promise<LLMResponse> {
  const gen = startGeneration(meta, params, false);
  try {
    const res = await call();
    const normalized = normalizeTokenUsage(res.usage);
    let { promptTokens, completionTokens, totalTokens } = normalized;
    let usageEstimated = false;
    if (totalTokens <= 0 && (res.content.length > 0 || params.messages.length > 0)) {
      promptTokens =
        normalized.promptTokens > 0
          ? normalized.promptTokens
          : estimateTokens(countMessageChars(params.messages));
      completionTokens =
        normalized.completionTokens > 0
          ? normalized.completionTokens
          : estimateTokens(res.content.length);
      totalTokens = promptTokens + completionTokens;
      usageEstimated = totalTokens > 0;
    }
    noteUsage(
      meta.provider,
      meta.model,
      { promptTokens, completionTokens, totalTokens },
      res.content,
      meta.keyTier ?? "paid",
    );
    meta.onUsage?.({ promptTokens, completionTokens, totalTokens });
    gen?.update({
      output: captureContent() ? res.content : undefined,
      usageDetails: totalTokens > 0
        ? { input: promptTokens, output: completionTokens, total: totalTokens }
        : undefined,
      metadata: {
        finishReason: res.finishReason,
        ...(usageEstimated ? { usageEstimated: true } : {}),
      },
    });
    gen?.end();
    return res;
  } catch (err) {
    failGeneration(gen, err);
    throw err;
  }
}

export async function* tracedStream(
  meta: CallMeta,
  params: GenerationParams,
  stream: () => AsyncIterable<string>,
): AsyncIterable<string> {
  const gen = startGeneration(meta, params, true);
  let out = "";
  let first: Date | undefined;
  try {
    for await (const t of stream()) {
      if (!first) {
        first = new Date();
        gen?.update({ completionStartTime: first });
      }
      out += t;
      yield t;
    }
    const promptTokens = estimateTokens(countMessageChars(params.messages));
    const completionTokens = estimateTokens(out.length);
    noteUsage(
      meta.provider,
      meta.model,
      { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
      out,
      meta.keyTier ?? "paid",
    );
    meta.onUsage?.({ promptTokens, completionTokens, totalTokens: promptTokens + completionTokens });
    gen?.update({
      output: captureContent() ? out : undefined,
      usageDetails: { input: promptTokens, output: completionTokens },
      metadata: { usageEstimated: true },
    });
    gen?.end();
  } catch (err) {
    failGeneration(gen, err);
    throw err;
  }
}

/** Browser link to a trace, when the Langfuse UI URL and project id are configured. */
export function langfuseTraceUrl(traceId: string | null | undefined): string | null {
  const base = (process.env.LANGFUSE_PUBLIC_URL || "").replace(/\/$/, "");
  const project = process.env.LANGFUSE_PROJECT_ID;
  if (!traceId || !base || !project) return null;
  return `${base}/project/${project}/traces/${traceId}`;
}
