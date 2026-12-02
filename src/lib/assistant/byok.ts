import {
  AI_PROVIDER_IDS,
  defaultModelForProvider,
  normalizeKeyTiers,
  routingForTask,
  storedTaskModel,
  type AiProviderId,
  type AiProvidersStored,
  type ResolvedAiCredentials,
} from "@/lib/ai/credentials";
import { normalizeGeminiModel } from "@/lib/ai/gemini-models";
import type { AvailableModelOption, ProviderCandidate } from "./types";

export const PROVIDER_LABELS: Record<AiProviderId, string> = {
  openai: "OpenAI",
  gemini: "Gemini",
  nvidia: "NVIDIA",
  anthropic: "Anthropic",
  groq: "Groq",
  custom: "Custom",
};

const POPULAR_BY_PROVIDER: Partial<Record<AiProviderId, string[]>> = {
  groq: ["llama-3.3-70b-versatile", "openai/gpt-oss-20b", "qwen/qwen3-32b"],
  gemini: ["gemini-3.6-flash", "gemini-2.5-flash", "gemini-2.5-pro"],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4.1-mini"],
  anthropic: ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
  nvidia: ["meta/llama-3.1-70b-instruct", "meta/llama-3.1-8b-instruct"],
};

export function buildCandidatesFromResolved(
  creds: ResolvedAiCredentials,
  stored: AiProvidersStored = {},
): ProviderCandidate[] {
  const order = routingForTask(stored.routing ?? {}, "generate", stored.taskModels);
  const fullOrder: AiProviderId[] = [
    ...order,
    ...AI_PROVIDER_IDS.filter((id) => !order.includes(id)),
  ];

  const candidates: ProviderCandidate[] = [];
  for (const id of fullOrder) {
    const resolved = creds[id];
    const keys = resolved?.apiKeys ?? [];
    if (!keys.length) continue;

    const rawModel =
      storedTaskModel(stored.taskModels, "generate", id) ||
      stored[id]?.textModel?.trim() ||
      defaultModelForProvider(id);
    const model = id === "gemini" ? normalizeGeminiModel(rawModel) : rawModel;
    const tiers = normalizeKeyTiers(stored[id]?.keyTiers, keys.length);
    const label = PROVIDER_LABELS[id] ?? id;

    keys.forEach((apiKey, keyIndex) => {
      if (!apiKey.trim()) return;
      candidates.push({
        provider: id,
        apiKey: apiKey.trim(),
        baseUrl: resolved.baseUrl,
        model,
        keyTier: tiers[keyIndex] ?? "free",
        keyIndex,
        label,
      });
    });
  }
  return candidates;
}

export function toAvailableModels(candidates: ProviderCandidate[]): AvailableModelOption[] {
  const byProvider = new Map<AiProviderId, ProviderCandidate[]>();
  for (const c of candidates) {
    const arr = byProvider.get(c.provider) ?? [];
    arr.push(c);
    byProvider.set(c.provider, arr);
  }

  const options: AvailableModelOption[] = [];
  for (const [provider, entries] of byProvider.entries()) {
    const first = entries[0];
    const seen = new Set<string>();
    const modelChoices = [first.model, ...(POPULAR_BY_PROVIDER[provider] ?? [])];
    for (const m of modelChoices) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      options.push({
        provider,
        model: m,
        label: `${PROVIDER_LABELS[provider] ?? provider} · ${m}`,
        keyTier: first.keyTier,
        configuredKeys: entries.length,
      });
    }
  }
  return options;
}

/** Default picker choice: the first model served by a free-tier key, if one is connected. */
export function pickDefaultFreeModel(models: AvailableModelOption[]): AvailableModelOption | null {
  return models.find((m) => m.keyTier === "free") ?? null;
}
