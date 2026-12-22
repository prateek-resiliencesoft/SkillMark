import type { AiKeyTier, AiProviderId, AiTaskKind, ResolvedAiCredentials } from "./credentials";
import {
  DEFAULT_TASK_ROUTING,
  decryptAiProviders,
  defaultModelForProvider,
  normalizeKeyTiers,
  resolveCredentials,
  routingForTask,
  storedTaskModel,
  taskModelOverride,
} from "./credentials";
import { createLogger } from "@/lib/logger";
import { configuredGeminiModel, GEMINI_FALLBACK_MODELS, normalizeGeminiModel } from "./gemini-models";
import { isAuthError, isQuotaError, keyChainExhaustedError, splitKeyList } from "./key-chain";
import { AnthropicProvider } from "./providers/anthropic";
import { CompatibleOpenAIProvider } from "./providers/compatible";
import { KimiProvider } from "./providers/kimi";
import { MinimaxProvider } from "./providers/minimax";
import { OpenAIProvider } from "./providers/openai";
import { stepUsage, tracedGenerate, tracedStream } from "./tracing";
import { buildUsageStep, recordAiRun, taskToAiFlow } from "./usage-recorder";
import type { LLMProvider } from "./types";
import { supabaseAdmin } from "@/lib/supabase/admin";

const log = createLogger("ai/registry");

type ChainEntry = {
  provider: LLMProvider;
  model: string;
  source: "org" | "env";
  keyIndex: number;
  /** Org keys use stored free|paid; env / legacy / omitted → paid (real spend). */
  keyTier?: AiKeyTier;
};

function modelFor(provider: LLMProvider, kind: "generator" | "report" = "generator"): string {
  const id = provider.id;
  if (kind === "report") {
    if (id === "openai") return process.env.OPENAI_REPORT_MODEL || process.env.OPENAI_MODEL || "gpt-4o";
    if (id === "gemini") return normalizeGeminiModel(process.env.GEMINI_REPORT_MODEL || process.env.GEMINI_MODEL || provider.defaultModel);
    if (id === "anthropic") return process.env.ANTHROPIC_REPORT_MODEL || process.env.ANTHROPIC_MODEL || provider.defaultModel;
  }
  if (id === "kimi") return "moonshot-v1-8k";
  if (id === "minimax") return "MiniMax-M2.1-lightning";
  if (
    id === "openai" ||
    id === "gemini" ||
    id === "nvidia" ||
    id === "anthropic" ||
    id === "custom"
  ) {
    return defaultModelForProvider(id);
  }
  return provider.defaultModel;
}

/** Org keys + env keys, read fresh from the DB on every call (no caching). */
export async function loadCredsPair(organizationId?: string | null) {
  let orgPlain = decryptAiProviders({});
  if (organizationId) {
    const { data } = await supabaseAdmin
      .from("org_integrations")
      .select("aiProviders")
      .eq("organizationId", organizationId)
      .maybeSingle();
    orgPlain = decryptAiProviders(data?.aiProviders);
  } else {
    // Platform ops / bug triage (no org): use superadmin-configured keys, then env.
    try {
      const { loadPlatformAiPlain } = await import("@/lib/ai/platform-credentials");
      orgPlain = await loadPlatformAiPlain();
    } catch {
      orgPlain = decryptAiProviders({});
    }
  }
  return {
    merged: resolveCredentials(orgPlain),
    envOnly: resolveCredentials({}),
    routing: orgPlain.routing ?? {},
    orgPlain,
  };
}

function providerInstance(
  id: AiProviderId,
  apiKey: string,
  baseUrl: string | undefined,
  untrustedBaseUrl = false,
): LLMProvider | null {
  if (!apiKey && id !== "custom") return null;
  if (id === "openai") {
    return new CompatibleOpenAIProvider({
      id: "openai",
      name: "OpenAI",
      models: openaiModels(),
      defaultModel: process.env.OPENAI_MODEL || "gpt-4o-mini",
      apiKey,
      baseURL: baseUrl,
    });
  }
  if (id === "gemini") {
    return new CompatibleOpenAIProvider({
      id: "gemini",
      name: "Google Gemini",
      models: geminiModels(),
      defaultModel: configuredGeminiModel(),
      apiKey,
      baseURL: baseUrl,
    });
  }
  if (id === "nvidia") {
    return new CompatibleOpenAIProvider({
      id: "nvidia",
      name: "NVIDIA",
      models: nvidiaModels(),
      defaultModel: process.env.NVIDIA_MODEL || "meta/llama-3.1-8b-instruct",
      apiKey,
      baseURL: baseUrl,
    });
  }
  if (id === "anthropic") {
    return new AnthropicProvider({
      apiKey,
      defaultModel: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514",
    });
  }
  if (id === "groq") {
    return new CompatibleOpenAIProvider({
      id: "groq",
      name: "Groq",
      models: groqModels(),
      defaultModel: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
      apiKey,
      baseURL: baseUrl,
    });
  }
  if (id === "custom") {
    return new CompatibleOpenAIProvider({
      id: "custom",
      name: "Custom / local",
      models: customModels(),
      defaultModel: process.env.CUSTOM_LLM_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini",
      apiKey: apiKey || "ollama",
      baseURL: baseUrl,
      untrustedBaseUrl,
    });
  }
  return null;
}

/**
 * Ordered candidates for a workload:
 * 1) Org routing order for the task (each provider's keys 1→N)
 * 2) Remaining org providers/keys not already listed
 * 3) Env keys
 * 4) Legacy Kimi/MiniMax
 *
 * Failover walks this list silently until one works.
 */
export async function resolveProviderChain(
  organizationId?: string | null,
  task: AiTaskKind = "standard",
): Promise<ChainEntry[]> {
  const { merged, envOnly, routing, orgPlain } = await loadCredsPair(organizationId);
  const order = routingForTask(routing, task, orgPlain.taskModels);
  const chain: ChainEntry[] = [];
  const seenKeys = new Set<string>();

  const pushKeys = (
    id: AiProviderId,
    keys: string[],
    baseUrl: string | undefined,
    source: "org" | "env",
    untrustedBaseUrl = false,
  ) => {
    const tiers =
      source === "org"
        ? normalizeKeyTiers(orgPlain[id]?.keyTiers, keys.length)
        : keys.map(() => "paid" as AiKeyTier);
    keys.forEach((k, keyIndex) => {
      if (!k || seenKeys.has(`${id}:${k}`)) return;
      const provider = providerInstance(id, k, baseUrl, untrustedBaseUrl);
      if (!provider) return;
      const studioModel = storedTaskModel(orgPlain.taskModels, task, id);
      chain.push({
        provider,
        // Studio hop → org provider text model → per-task env override → provider default.
        model:
          studioModel ||
          (source === "org" && orgPlain[id]?.textModel) ||
          taskModel(task, id) ||
          modelFor(provider),
        source,
        keyIndex,
        keyTier: tiers[keyIndex] ?? "free",
      });
      seenKeys.add(`${id}:${k}`);
    });
  };

  // Org keys in task priority order (primary → backups), each with up to 5 keys.
  for (const id of order) {
    if (merged[id].from === "org" && merged[id].apiKeys.length) {
      pushKeys(id, merged[id].apiKeys, merged[id].baseUrl, "org", merged[id].untrustedBaseUrl);
    }
  }
  // Any other org-configured providers not in the task list.
  for (const id of SETTINGS_ORDER) {
    if (order.includes(id)) continue;
    if (merged[id].from === "org" && merged[id].apiKeys.length) {
      pushKeys(id, merged[id].apiKeys, merged[id].baseUrl, "org", merged[id].untrustedBaseUrl);
    }
  }
  // Env fallbacks last (platform defaults).
  for (const id of order.length ? order : SETTINGS_ORDER) {
    if (envOnly[id].from === "env" && envOnly[id].apiKeys.length) {
      pushKeys(id, envOnly[id].apiKeys, envOnly[id].baseUrl, "env");
    }
  }
  for (const id of SETTINGS_ORDER) {
    if (envOnly[id].from === "env" && envOnly[id].apiKeys.length) {
      pushKeys(id, envOnly[id].apiKeys, envOnly[id].baseUrl, "env");
    }
  }

  const envMap = buildFromCreds(envOnly);
  if (process.env.KIMI_API_KEY && envMap.has("kimi")) {
    chain.push({
      provider: envMap.get("kimi")!,
      model: modelFor(envMap.get("kimi")!),
      source: "env",
      keyIndex: 0,
      keyTier: "paid",
    });
  }
  if (process.env.MINIMAX_API_KEY && envMap.has("minimax")) {
    chain.push({
      provider: envMap.get("minimax")!,
      model: modelFor(envMap.get("minimax")!),
      source: "env",
      keyIndex: 0,
      keyTier: "paid",
    });
  }
  return chain;
}

function taskModel(task: AiTaskKind, id: AiProviderId): string | null {
  const m = taskModelOverride(task, id);
  if (!m) return null;
  return id === "gemini" ? normalizeGeminiModel(m) : m;
}

export { isQuotaError };

/** Transient / auth / quota / dead model → try next key or provider. Client only sees error after chain exhausted. */
export function shouldFailover(err: unknown): boolean {
  const e = err as { status?: number; message?: string; code?: string; name?: string };
  if (isQuotaError(err)) return true;
  if (e?.status === 401 || e?.status === 403) return true;
  // Wrong/retired model id for this provider — try next key/provider with its own model.
  if (e?.status === 404 || e?.status === 410) return true;
  // 400 often = bad model id / max_tokens / unsupported response_format on compat APIs
  if (e?.status === 400 || e?.status === 408 || e?.status === 500 || e?.status === 502 || e?.status === 503 || e?.status === 504) {
    return true;
  }
  const msg = e?.message ?? "";
  if (/api key not valid|invalid api key|incorrect api key|API_KEY_INVALID|unauthori[sz]ed|permission denied/i.test(msg)) {
    return true;
  }
  if (/410\s+status code|gone|retired|no longer (available|supported)|model .*unavailable|not found/i.test(msg)) {
    return true;
  }
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network|socket hang up|overloaded|unavailable/i.test(msg)) {
    return true;
  }
  if (e?.name === "AbortError" || e?.code === "ECONNRESET") return true;
  return false;
}

/** Never send a Gemini model id to OpenAI (or vice versa). */
export function modelFitsProvider(provider: LLMProvider, model?: string | null): boolean {
  if (!model?.trim()) return false;
  const m = model.trim().toLowerCase();
  if (provider.models.some((x) => x.toLowerCase() === m)) return true;
  const id = provider.id;
  if (id === "custom") return true; // custom endpoint accepts whatever the org configured
  if (id === "gemini") return m.startsWith("gemini") || m.startsWith("models/gemini");
  if (id === "openai") return /^(gpt-|o[1-9]|chatgpt|text-embedding|ft:)/.test(m);
  if (id === "anthropic") return m.startsWith("claude");
  if (id === "nvidia") return m.includes("/") || m.startsWith("meta") || m.startsWith("nvidia");
  if (id === "groq") {
    return (
      m.includes("/") ||
      m.startsWith("llama") ||
      m.startsWith("gemma") ||
      m.startsWith("mixtral") ||
      m.startsWith("qwen") ||
      m.includes("gpt-oss")
    );
  }
  if (id === "kimi") return m.includes("moonshot") || m.includes("kimi");
  if (id === "minimax") return m.toLowerCase().includes("minimax");
  return false;
}

/**
 * Wraps the chain: on 429/quota it moves to the next key/provider. The caller's
 * model is used only for the first entry; others use their own default model.
 */
export type FailoverRunMeta = {
  organizationId?: string | null;
  task?: AiTaskKind;
  flow?: string;
  subject?: { type: string; id: string };
};

export class FailoverProvider implements LLMProvider {
  id: string;
  name: string;
  models: string[];
  defaultModel: string;
  private last: ChainEntry;
  /** Per-key failures seen by this instance (no key material — provider/source/slot only). */
  failures: { provider: string; source: "org" | "env"; keyIndex: number; status?: number; message: string; at: string }[] = [];
  /** Which entry finally served the call. */
  served: { provider: string; source: "org" | "env"; keyIndex: number; failover: boolean } | null = null;
  private noteFailure(e: ChainEntry, err: unknown) {
    this.failures.push({
      provider: e.provider.id,
      source: e.source,
      keyIndex: e.keyIndex,
      status: (err as { status?: number })?.status,
      message: err instanceof Error ? err.message : String(err),
      at: new Date().toISOString(),
    });
  }
  constructor(private chain: ChainEntry[], private runMeta?: FailoverRunMeta) {
    this.last = chain[0];
    this.id = chain[0].provider.id;
    this.name = chain[0].provider.name;
    this.models = chain[0].provider.models;
    this.defaultModel = chain[0].provider.defaultModel;
  }
  /** Underlying SDK client of the entry tried last (used by quota probes). */
  get client(): unknown {
    return (this.last.provider as unknown as { client?: unknown }).client;
  }
  get lastProviderLabel(): string {
    return `${this.last.provider.id}/${this.last.source}`;
  }
  /** Clear error once every key has failed; status is 429 when any key was out of quota. */
  private allFailed(err: unknown, sawQuota: boolean, onlyQuotaOrAuth: boolean): Error {
    const tried = this.chain.map((c) => `${c.provider.id}/${c.source}#${c.keyIndex + 1}`).join(", ");
    log.error(
      `All AI keys failed${sawQuota ? " (quota)" : ""}: ${tried}\n` +
        this.failures
          .map((f) => `  ${f.provider}/${f.source}#${f.keyIndex + 1} → ${f.status ?? "err"}: ${f.message.replace(/\s+/g, " ").slice(0, 300)}`)
          .join("\n"),
    );
    return keyChainExhaustedError(tried, err, sawQuota, onlyQuotaOrAuth);
  }
  /**
   * Per-entry model: use requested only if it belongs to THIS provider.
   * Failover to OpenAI must never keep a Gemini model id (and vice versa).
   */
  private modelForEntry(_i: number, requested?: string) {
    const e = this.chain[_i];
    if (requested && modelFitsProvider(e.provider, requested)) return requested;
    return e.model; // provider's own default (OPENAI_MODEL / GEMINI_MODEL / …)
  }
  private recordDirectUsage(
    e: ChainEntry,
    model: string,
    usage: { promptTokens: number; completionTokens: number; totalTokens: number },
    ms: number,
  ) {
    // Runs inside runGraph() already aggregate step tokens into the parent ai_runs row.
    if (stepUsage.getStore()) return;
    const orgId = this.runMeta?.organizationId;
    if (!orgId) return;
    const flow = taskToAiFlow(this.runMeta?.task, this.runMeta?.flow);
    void recordAiRun({
      organizationId: orgId,
      flow,
      subject: this.runMeta?.subject,
      steps: [
        buildUsageStep({
          node: flow,
          label: `${flow} (${e.provider.id})`,
          provider: e.provider.id,
          model,
          keyTier: e.keyTier ?? "paid",
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
          ms,
        }),
      ],
    });
  }

  async generateResponse(params: Parameters<LLMProvider["generateResponse"]>[0]) {
    let lastErr: unknown;
    let sawQuota = false;
    let onlyQuotaOrAuth = true;
    const t0 = Date.now();
    for (let i = 0; i < this.chain.length; i++) {
      params.signal?.throwIfAborted(); // budget spent: don't start another key
      const e = this.chain[i];
      this.last = e;
      // Per-attempt limit only while a backup remains; the last entry gets the rest of the deadline.
      const attemptTimeout =
        params.attemptTimeoutMs && i < this.chain.length - 1 ? AbortSignal.timeout(params.attemptTimeoutMs) : null;
      const signal = attemptTimeout
        ? params.signal
          ? AbortSignal.any([params.signal, attemptTimeout])
          : attemptTimeout
        : params.signal;
      try {
        const model = this.modelForEntry(i, params.model);
        const res = await tracedGenerate(
          {
            provider: e.provider.id,
            source: e.source,
            keyIndex: e.keyIndex,
            keyTier: e.keyTier ?? "paid",
            model,
            attempt: i + 1,
          },
          params,
          () => e.provider.generateResponse({ ...params, signal, model }),
        );
        this.served = { provider: e.provider.id, source: e.source, keyIndex: e.keyIndex, failover: i > 0 };
        const usedModel = res.model || model;
        const estIn = Math.ceil(
          params.messages.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 1000), 0) / 4,
        );
        const estOut = Math.ceil((res.content?.length ?? 0) / 4);
        const promptTokens = res.usage?.promptTokens ?? estIn;
        const completionTokens = res.usage?.completionTokens ?? estOut;
        const totalTokens = res.usage?.totalTokens ?? promptTokens + completionTokens;
        this.recordDirectUsage(e, usedModel, { promptTokens, completionTokens, totalTokens }, Date.now() - t0);
        log.info(
          `AI call served by ${e.provider.id} (${e.source} key #${e.keyIndex + 1})${i > 0 ? " after failover" : ""}`,
        );
        return res;
      } catch (err) {
        lastErr = err;
        this.noteFailure(e, err);
        if (params.signal?.aborted) throw err;
        sawQuota ||= isQuotaError(err);
        onlyQuotaOrAuth &&= isQuotaError(err) || isAuthError(err);
        if (!attemptTimeout?.aborted && !shouldFailover(err)) throw err;
        if (i === this.chain.length - 1) throw this.allFailed(err, sawQuota, onlyQuotaOrAuth);
        log.warn(
          `${e.provider.id} (${e.source} key #${e.keyIndex + 1}) failed (${(err as { status?: number })?.status ?? "err"}): ${failureText(err)} — trying next`,
        );
      }
    }
    throw lastErr;
  }
  async *streamResponse(params: Parameters<LLMProvider["streamResponse"]>[0]) {
    let lastErr: unknown;
    let sawQuota = false;
    let onlyQuotaOrAuth = true;
    const t0 = Date.now();
    for (let i = 0; i < this.chain.length; i++) {
      params.signal?.throwIfAborted();
      const e = this.chain[i];
      this.last = e;
      let yielded = false;
      try {
        const model = this.modelForEntry(i, params.model);
        for await (const t of tracedStream(
          {
            provider: e.provider.id,
            source: e.source,
            keyIndex: e.keyIndex,
            keyTier: e.keyTier ?? "paid",
            model,
            attempt: i + 1,
            onUsage: (u) => this.recordDirectUsage(e, model, u, Date.now() - t0),
          },
          params,
          () => e.provider.streamResponse({ ...params, model }),
        )) {
          yielded = true;
          yield t;
        }
        this.served = { provider: e.provider.id, source: e.source, keyIndex: e.keyIndex, failover: i > 0 };
        return;
      } catch (err) {
        lastErr = err;
        this.noteFailure(e, err);
        if (params.signal?.aborted) throw err;
        sawQuota ||= isQuotaError(err);
        onlyQuotaOrAuth &&= isQuotaError(err) || isAuthError(err);
        // Mid-stream failure after tokens were sent cannot silently switch providers.
        if (yielded || !shouldFailover(err)) throw err;
        if (i === this.chain.length - 1) throw this.allFailed(err, sawQuota, onlyQuotaOrAuth);
        log.warn(
          `${e.provider.id} (${e.source} key #${e.keyIndex + 1}) failed (${(err as { status?: number })?.status ?? "err"}): ${failureText(err)} — trying next`,
        );
      }
    }
    throw lastErr;
  }
}

/** One-line error reason for logs (provider message only; requests and keys are never included). */
function failureText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300);
}

function openaiModels() {
  return Array.from(
    new Set(
      [process.env.OPENAI_MODEL, process.env.OPENAI_REPORT_MODEL, "gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "gpt-3.5-turbo", "o3-mini"].filter(
        (m): m is string => !!m,
      ),
    ),
  );
}

function geminiModels() {
  // Prefer current Flash; keep aliases so dead-model retries can cascade.
  return Array.from(new Set([configuredGeminiModel(), ...GEMINI_FALLBACK_MODELS, "gemini-flash-latest"]));
}

function nvidiaModels() {
  const d = process.env.NVIDIA_MODEL || "meta/llama-3.1-8b-instruct";
  return Array.from(new Set([d, "meta/llama-3.1-8b-instruct", "meta/llama-3.1-70b-instruct"]));
}

function groqModels() {
  const d = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
  return Array.from(
    new Set([d, "openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"]),
  );
}

function customModels() {
  const d = process.env.CUSTOM_LLM_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini";
  return Array.from(new Set([d, "gpt-4o-mini", "llama3.2", "qwen2.5"]));
}

function buildFromCreds(creds: ResolvedAiCredentials): Map<string, LLMProvider> {
  const map = new Map<string, LLMProvider>();
  for (const id of SETTINGS_ORDER) {
    const first = creds[id].apiKeys[0];
    if (!first && id !== "custom") continue;
    const p = providerInstance(id, first || "ollama", creds[id].baseUrl, creds[id].untrustedBaseUrl);
    if (p) map.set(id, p);
  }
  // Legacy env-only providers (not in Settings → AI UI).
  map.set("kimi", new KimiProvider());
  map.set("minimax", new MinimaxProvider());
  return map;
}

const SETTINGS_ORDER: AiProviderId[] = ["openai", "gemini", "nvidia", "anthropic", "groq", "custom"];
const LEGACY_ORDER = ["kimi", "minimax"] as const;

function pickDefault(map: Map<string, LLMProvider>, creds: ResolvedAiCredentials): LLMProvider {
  // Org Settings → AI always wins over .env when any org key is present.
  const preferOrg = SETTINGS_ORDER.some((id) => creds[id].from === "org");
  for (const id of SETTINGS_ORDER) {
    const from = creds[id].from;
    if (preferOrg ? from === "org" : from !== "none") {
      if (map.has(id) && creds[id].apiKeys.length) return map.get(id)!;
    }
  }
  // Legacy env-only providers (Kimi / MiniMax) — last resort, never above Settings.
  for (const id of LEGACY_ORDER) {
    if (id === "kimi" && process.env.KIMI_API_KEY) return map.get(id)!;
    if (id === "minimax" && process.env.MINIMAX_API_KEY) return map.get(id)!;
  }
  throw new Error(
    "No LLM provider configured. Add an API key in Project Settings → AI, or set OPENAI_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY / NVIDIA_API_KEY / GROQ_API_KEY in .env.",
  );
}

function matchProvider(map: Map<string, LLMProvider>, idOrModel?: string | null): LLMProvider | null {
  if (!idOrModel) return null;
  if (map.has(idOrModel)) return map.get(idOrModel)!;
  for (const p of map.values()) {
    if (p.models.some((m) => m.toLowerCase() === idOrModel.toLowerCase())) return p;
  }
  return null;
}

const keyOrEmpty = splitKeyList;

/** Sync env-only resolver (tests / callers without org context). */
export function getProvider(idOrModel?: string | null): LLMProvider {
  const empty = resolveEmptyCreds();
  const map = buildFromCreds(empty);
  return matchProvider(map, idOrModel) ?? pickDefault(map, empty);
}

export function listProviders(): LLMProvider[] {
  return Array.from(buildFromCreds(resolveEmptyCreds()).values());
}

function resolveEmptyCreds(): ResolvedAiCredentials {
  return {
    openai: {
      apiKeys: keyOrEmpty(process.env.OPENAI_API_KEY),
      baseUrl: process.env.OPENAI_BASE_URL,
      from: process.env.OPENAI_API_KEY ? "env" : "none",
    },
    gemini: {
      apiKeys: keyOrEmpty(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
      from: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY ? "env" : "none",
    },
    nvidia: {
      apiKeys: keyOrEmpty(process.env.NVIDIA_API_KEY || process.env.NGC_API_KEY),
      baseUrl: "https://integrate.api.nvidia.com/v1",
      from: process.env.NVIDIA_API_KEY || process.env.NGC_API_KEY ? "env" : "none",
    },
    anthropic: {
      apiKeys: keyOrEmpty(process.env.ANTHROPIC_API_KEY),
      from: process.env.ANTHROPIC_API_KEY ? "env" : "none",
    },
    groq: {
      apiKeys: keyOrEmpty(process.env.GROQ_API_KEY),
      baseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
      from: process.env.GROQ_API_KEY ? "env" : "none",
    },
    custom: {
      apiKeys: keyOrEmpty(process.env.CUSTOM_LLM_API_KEY || process.env.OPENAI_API_KEY),
      baseUrl: process.env.CUSTOM_LLM_BASE_URL || process.env.OPENAI_BASE_URL,
      from: process.env.CUSTOM_LLM_BASE_URL || process.env.CUSTOM_LLM_API_KEY || process.env.OPENAI_API_KEY ? "env" : "none",
    },
  };
}

/** Provider with failover across keys then backup providers for a task. */
export async function resolveProvider(opts?: {
  organizationId?: string | null;
  /** @deprecated Soft hint only — Settings → AI task routing owns order. Kept for API compat. */
  idOrModel?: string | null;
  task?: AiTaskKind;
  flow?: string;
  subject?: { type: string; id: string };
}): Promise<LLMProvider> {
  const chain = await resolveProviderChain(opts?.organizationId, opts?.task ?? "standard");
  if (!chain.length) {
    throw new Error(
      "No LLM provider configured. Add an API key in Settings → AI Providers, or set OPENAI_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY / NVIDIA_API_KEY / GROQ_API_KEY in .env.",
    );
  }
  // Do NOT reorder by interview.llmProvider — that forced Gemini model ids onto OpenAI after
  // failover/routing. Task priority list in Settings → AI is the source of truth.
  void opts?.idOrModel;
  log.info(
    `AI provider chain task=${opts?.task ?? "standard"}${opts?.organizationId ? ` org=${opts.organizationId.slice(0, 8)}` : ""}: ${chain
      .map((e) => `${e.provider.id}/${e.source}#${e.keyIndex + 1}:${e.model}`)
      .join(" → ")}`,
  );
  return new FailoverProvider(chain, {
    organizationId: opts?.organizationId,
    task: opts?.task ?? "standard",
    flow: opts?.flow,
    subject: opts?.subject,
  });
}

export async function resolveTaskModels(
  organizationId?: string | null,
  task: AiTaskKind = "generate",
  opts?: { flow?: string; subject?: { type: string; id: string } },
): Promise<{
  provider: LLMProvider;
  generatorModel: string;
  reportModel: string;
}> {
  const mapped: AiTaskKind =
    task === "report" ? "report" : task === "resume" ? "resume" : task === "generate" ? "generate" : task;
  const provider = (await resolveProvider({ organizationId, task: mapped, flow: opts?.flow, subject: opts?.subject })) as FailoverProvider;
  const head = (provider as unknown as { chain: ChainEntry[] }).chain[0].provider;
  return { provider, generatorModel: modelFor(head), reportModel: modelFor(head, "report") };
}

export { DEFAULT_TASK_ROUTING };

/** @deprecated Prefer resolveTaskModels — kept for sync callers. */
export const REPORT_MODEL = process.env.OPENAI_API_KEY
  ? process.env.OPENAI_REPORT_MODEL || process.env.OPENAI_MODEL || "gpt-4o"
  : process.env.KIMI_API_KEY
    ? "kimi-k2.5"
    : "MiniMax-M2.1-lightning";

/** @deprecated Prefer resolveTaskModels — kept for sync callers. */
export const GENERATOR_MODEL = process.env.OPENAI_API_KEY
  ? process.env.OPENAI_MODEL || "gpt-4o-mini"
  : process.env.KIMI_API_KEY
    ? "moonshot-v1-8k"
    : "MiniMax-M2.1-lightning";

// Re-export legacy class for any direct imports
export { OpenAIProvider };

/** @deprecated Failover is built into resolveProvider/resolveTaskModels; kept for callers. */
export async function resolveFallbackProviders(
  _organizationId: string | null | undefined,
  _excludeId: string,
): Promise<{ provider: LLMProvider; model: string }[]> {
  return [];
}
