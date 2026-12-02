import { createHash } from "node:crypto";
import type { AiProviderId } from "@/lib/ai/credentials";
import { listProviderModels } from "@/lib/ai/list-models";
import { PROVIDER_LABELS, toAvailableModels } from "./byok";
import type { AvailableModelOption, ProviderCandidate } from "./types";

const TTL_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 6_000;
const MAX_PER_PROVIDER = 60;

const NON_CHAT =
  /embed|whisper|tts|speech|transcribe|audio|realtime|dall-e|image|imagen|veo|lyria|moderation|guard|rerank|safety|aqa|robotics|computer-use|learnlm|davinci|babbage|-instruct$|vision-preview|live|nemoretriever|parse|clip|deplot|reward|fuyu|neva|kosmos|banana/i;

/** Chat-capable model ids only (provider /models lists also return embeddings, speech, image models…). */
export function isChatModel(provider: AiProviderId, id: string): boolean {
  if (!id || NON_CHAT.test(id)) return false;
  if (provider === "gemini") return /^gemini-/i.test(id);
  if (provider === "openai") return /^(gpt-|o\d|chatgpt)/i.test(id);
  return true;
}

const cache = new Map<string, { at: number; ids: string[] }>();

async function liveModelIds(c: ProviderCandidate): Promise<string[]> {
  // Custom endpoints are tenant-supplied URLs; never fetched from here (no SSRF guard on this path).
  if (c.provider === "custom") return [];
  const key = `${c.provider}:${c.baseUrl ?? ""}:${createHash("sha256").update(c.apiKey).digest("hex").slice(0, 16)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.ids;
  try {
    const listed = await listProviderModels({
      provider: c.provider,
      apiKey: c.apiKey,
      baseUrl: c.baseUrl,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const ids = Array.from(new Set(listed.map((m) => m.id).filter((id) => isChatModel(c.provider, id)))).sort();
    cache.set(key, { at: Date.now(), ids });
    return ids;
  } catch {
    return hit?.ids ?? [];
  }
}

/**
 * Every chat model for each connected provider (live from the provider with the org's key),
 * falling back to the curated list when the provider can't be reached.
 */
export async function listConnectedProviderModels(candidates: ProviderCandidate[]): Promise<AvailableModelOption[]> {
  const fallback = toAvailableModels(candidates);
  const firstByProvider = new Map<AiProviderId, { first: ProviderCandidate; keys: number }>();
  for (const c of candidates) {
    const cur = firstByProvider.get(c.provider);
    if (cur) cur.keys++;
    else firstByProvider.set(c.provider, { first: c, keys: 1 });
  }

  const groups = await Promise.all(
    Array.from(firstByProvider.entries()).map(async ([provider, { first, keys }]) => {
      const live = await liveModelIds(first);
      if (!live.length) return fallback.filter((o) => o.provider === provider);
      const ids = [first.model, ...live.filter((id) => id !== first.model)].slice(0, MAX_PER_PROVIDER);
      return ids.map<AvailableModelOption>((model) => ({
        provider,
        model,
        label: `${PROVIDER_LABELS[provider] ?? provider} · ${model}`,
        keyTier: first.keyTier,
        configuredKeys: keys,
      }));
    }),
  );
  return groups.flat();
}
