import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { createLogger } from "@/lib/logger";
import { safeFetch } from "@/lib/network-security";
import {
  geminiAcceptsTemperature,
  geminiModelChain,
  geminiSupportsReasoningEffort,
  googleErrorStatus,
  isModelRejection,
  isReasoningEffortRejection,
  unwrapGeminiErrorBody,
} from "../gemini-models";
import { isQuotaError } from "../key-chain";
import { normalizeTokenUsage } from "../tracing";
import type { GenerationParams, LLMMessage, LLMProvider, LLMResponse } from "../types";

const log = createLogger("ai/compatible");

/**
 * Gemini counts quota per Google project AND per model, so a full model says nothing about the next one.
 * Full (key, model) pairs are remembered in memory and tried last until their cooldown ends.
 */
const quotaCooldown = new Map<string, number>();
const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 30 * 60_000;

/**
 * fetch for the OpenAI SDK: Gemini's compat endpoint returns errors as a JSON
 * array, which the SDK reports as "(no body)". Re-shape it to `{error:{…}}`.
 */
function unwrapping(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await base(input, init);
    if (res.ok) return res;
    const text = await res.text().catch(() => "");
    const unwrapped = unwrapGeminiErrorBody(text);
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    if (unwrapped) headers.set("content-type", "application/json");
    return new Response(unwrapped ?? text, { status: res.status, statusText: res.statusText, headers });
  };
}

export const unwrappingFetch: typeof fetch = unwrapping((input, init) => fetch(input, init));

const MAX_TENANT_LLM_RESPONSE_BYTES = 20 * 1024 * 1024;

/** For tenant-configured base URLs: public https only, IP-pinned, redirects revalidated, size-capped. */
export const guardedUnwrappingFetch: typeof fetch = unwrapping((input, init) =>
  safeFetch(input instanceof Request ? input.url : String(input), {
    ...init,
    maxBytes: MAX_TENANT_LLM_RESPONSE_BYTES,
    timeoutMs: 300_000,
  }),
);

export type CompatibleProviderOptions = {
  id: string;
  name: string;
  models: string[];
  defaultModel: string;
  apiKey: string;
  baseURL?: string;
  /** baseURL is tenant-supplied; route requests through the SSRF guard. */
  untrustedBaseUrl?: boolean;
};

/** OpenAI-compatible chat provider (OpenAI, Gemini OpenAI mode, NVIDIA NIM, Ollama, etc.). */
export class CompatibleOpenAIProvider implements LLMProvider {
  id: string;
  name: string;
  models: string[];
  defaultModel: string;
  private client: OpenAI;

  constructor(opts: CompatibleProviderOptions) {
    this.id = opts.id;
    this.name = opts.name;
    this.models = opts.models;
    this.defaultModel = opts.defaultModel;
    this.client = new OpenAI({
      apiKey: opts.apiKey || "unused",
      baseURL: opts.baseURL || undefined,
      fetch: opts.untrustedBaseUrl ? guardedUnwrappingFetch : unwrappingFetch,
    });
  }

  private get isGemini() {
    return this.id === "gemini";
  }

  /** Gemini: retired ids mapped to their replacement, then the fallback models. Others: just the model. */
  private modelChain(model: string): string[] {
    if (!this.isGemini) return [model];
    const now = Date.now();
    const full = (m: string) => Number((quotaCooldown.get(this.cooldownKey(m)) ?? 0) > now);
    return geminiModelChain(model).sort((a, b) => full(a) - full(b));
  }

  private cooldownKey(model: string): string {
    return `${this.client.apiKey}\n${model}`;
  }

  /** Records a quota hit; true when another model on this key is worth trying. */
  private noteQuota(err: unknown, model: string): boolean {
    if (!this.isGemini || !isQuotaError(err)) return false;
    const e = err as { error?: { message?: string }; message?: string };
    const detail = `${e?.error?.message ?? ""} ${e?.message ?? ""}`;
    const wait = /per[\s_-]*day|PerDay|daily/i.test(detail)
      ? MAX_COOLDOWN_MS
      : (providerRetryAfterMs(err, detail) ?? DEFAULT_COOLDOWN_MS);
    quotaCooldown.set(this.cooldownKey(model), Date.now() + Math.min(wait, MAX_COOLDOWN_MS));
    return true;
  }

  private temperatureFor(model: string, requested?: number): { temperature?: number } {
    if (this.isGemini && !geminiAcceptsTemperature(model)) return {};
    return { temperature: requested ?? 0.7 };
  }

  private toOpenAIMessages(messages: LLMMessage[]): ChatCompletionMessageParam[] {
    const out = messages.map((m) => ({
      role: m.role,
      content: m.content as string & Array<unknown>,
    }));
    if (out.length > 0 && out.every((m) => m.role === "system")) {
      out[out.length - 1] = { ...out[out.length - 1], role: "user" };
    }
    return out as ChatCompletionMessageParam[];
  }

  async generateResponse(params: GenerationParams & { model?: string }): Promise<LLMResponse> {
    const chain = this.modelChain(params.model ?? this.defaultModel);
    let lastErr: unknown;
    for (let i = 0; i < chain.length; i++) {
      const model = chain[i];
      // Opt-in only (e.g. batch generation): Gemini 2.5+/3+ think by default, which is slow.
      const effort =
        params.reasoningEffort && this.isGemini && geminiSupportsReasoningEffort(model)
          ? params.reasoningEffort
          : undefined;
      const create = (withEffort: boolean) =>
        this.client.chat.completions.create({
          model,
          messages: this.toOpenAIMessages(params.messages),
          ...this.temperatureFor(model, params.temperature),
          max_tokens: params.maxTokens ?? 2048,
          ...(params.jsonMode && { response_format: { type: "json_object" as const } }),
          ...(withEffort && effort && { reasoning_effort: effort }),
        // With another model still to try, don't let the SDK sleep on a 429.
        }, { signal: params.signal, maxRetries: params.maxRetries ?? (this.isGemini && i < chain.length - 1 ? 0 : undefined) });
      try {
        let response: Awaited<ReturnType<typeof create>>;
        try {
          response = await create(!!effort);
        } catch (err) {
          // Never let the optional speed hint break a call: retry this model once without it.
          if (!effort || params.signal?.aborted || !isReasoningEffortRejection(err)) throw err;
          log.warn(`${this.name} rejected reasoning_effort for "${model}" (${describeApiError(err)}) — retrying without it`);
          response = await create(false);
        }
        if (i > 0) log.warn(`${this.name}: "${chain[0]}" was unavailable; served by fallback model "${model}"`);
        const choice = response.choices[0];
        return {
          content: choice.message.content ?? "",
          finishReason: choice.finish_reason ?? "stop",
          model,
          usage: response.usage
            ? normalizeTokenUsage({
                promptTokens: response.usage.prompt_tokens,
                completionTokens: response.usage.completion_tokens,
                totalTokens: response.usage.total_tokens,
              })
            : undefined,
        };
      } catch (err) {
        lastErr = err;
        const full = this.noteQuota(err, model);
        if (params.signal?.aborted || i === chain.length - 1 || !(full || isModelRejection(err))) break;
        log.warn(`${this.name} rejected model "${model}" (${describeApiError(err)}) — trying "${chain[i + 1]}"`);
      }
    }
    throw enrichOpenAIError(lastErr, this.name, chain[0]);
  }

  async *streamResponse(params: GenerationParams & { model?: string }): AsyncIterable<string> {
    const chain = this.modelChain(params.model ?? this.defaultModel);
    let lastErr: unknown;
    for (let i = 0; i < chain.length; i++) {
      const model = chain[i];
      let yielded = false;
      try {
        const stream = await this.client.chat.completions.create({
          model,
          messages: this.toOpenAIMessages(params.messages),
          ...this.temperatureFor(model, params.temperature),
          max_tokens: params.maxTokens ?? 2048,
          stream: true,
        });
        for await (const chunk of stream) {
          const content = chunk.choices[0]?.delta?.content;
          if (content) {
            yielded = true;
            yield content;
          }
        }
        return;
      } catch (err) {
        lastErr = err;
        const full = this.noteQuota(err, model);
        if (yielded || i === chain.length - 1 || !(full || isModelRejection(err))) break;
        log.warn(`${this.name} rejected model "${model}" (${describeApiError(err)}) — trying "${chain[i + 1]}"`);
      }
    }
    throw enrichOpenAIError(lastErr, this.name, chain[0]);
  }
}

/** "400 FAILED_PRECONDITION: <Google message>" — status + provider reason, never request data. */
export function describeApiError(err: unknown): string {
  const e = err as { status?: number; message?: string; error?: { message?: string } } | null;
  const reason = googleErrorStatus(err);
  const msg = (e?.error?.message || e?.message || String(err)).replace(/\s+/g, " ").trim().slice(0, 300);
  return [e?.status, reason].filter(Boolean).join(" ") + (msg ? `: ${msg}` : "");
}

/** Retry-After header, Google RetryInfo "retryDelay": "1911s", or "Please retry in 31m51s" / "23.4s". */
function providerRetryAfterMs(err: unknown, detail: string): number | null {
  const headers = (err as { headers?: Record<string, string> | Headers } | null)?.headers;
  const ra = headers && typeof (headers as Headers).get === "function"
    ? (headers as Headers).get("retry-after")
    : (headers as Record<string, string> | undefined)?.["retry-after"];
  const n = Number(ra);
  if (ra && Number.isFinite(n) && n > 0) return Math.ceil(n * 1000);
  const m = detail.match(/retry in\s+(\d+)\s*m\s*(?:(\d+(?:\.\d+)?)\s*s)?/i);
  if (m) return Math.ceil((Number(m[1]) * 60 + Number(m[2] ?? 0)) * 1000);
  const sec = detail.match(/retry in\s+(\d+(?:\.\d+)?)\s*s/i) ?? detail.match(/"?retryDelay"?\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  return sec ? Math.ceil(Number(sec[1]) * 1000) : null;
}

function enrichOpenAIError(err: unknown, providerName: string, model: string): Error {
  const e = err as { status?: number; message?: string; error?: { message?: string } };
  const detail = e?.error?.message || e?.message || String(err);
  const status = e?.status;
  const wrap = (message: string, code: number) => {
    const out = new Error(message) as Error & { status?: number };
    out.status = code;
    return out;
  };
  if (status === 410 || /410\s+status code|gone|retired|no longer (available|supported)/i.test(detail)) {
    return wrap(
      `${providerName} model "${model}" is gone (410). Set a current model in Settings → AI or GEMINI_MODEL / OPENAI_MODEL.`,
      410,
    );
  }
  if (status === 404 || /404|no longer available/i.test(detail)) {
    return wrap(`${providerName} model "${model}" unavailable (404). ${detail}`, 404);
  }
  if (status === 429 || /429|quota|rate.?limit/i.test(detail)) {
    const out = wrap(
      `${providerName} rate/quota limit (429) for "${model}". Wait and retry, or add another key in Settings → AI.`,
      429,
    ) as Error & { status?: number; retryAfterMs?: number; quotaScope?: "day" };
    // Metadata only (message unchanged): the provider's own "retry in …" hint, for callers that show it.
    const retryAfterMs = providerRetryAfterMs(err, detail);
    if (retryAfterMs != null) out.retryAfterMs = retryAfterMs;
    if (/per[\s_-]*day|PerDay|daily/i.test(detail)) out.quotaScope = "day";
    return out;
  }
  if (status === 400 || /\b400\b\s*status code/i.test(detail)) {
    const reason = googleErrorStatus(err);
    const hint = /free tier|billing|location is not supported|FAILED_PRECONDITION/i.test(`${reason ?? ""} ${detail}`)
      ? " Billing/region problem on this key's Google project: enable billing in Google AI Studio (or use a key from a supported region)."
      : /API_KEY|api key/i.test(detail)
        ? " The API key itself was refused."
        : /no body/i.test(detail)
          ? " Provider sent no reason."
          : "";
    return wrap(
      `${providerName} rejected request for "${model}" (400${reason ? ` ${reason}` : ""}${/no body/i.test(detail) ? ", empty body" : ""}): ${detail.replace(/\s+/g, " ").slice(0, 300)}.${hint}`,
      400,
    );
  }
  if (err instanceof Error) {
    if (status && !(err as Error & { status?: number }).status) {
      (err as Error & { status?: number }).status = status;
    }
    return err;
  }
  return wrap(detail, status ?? 500);
}
