import { createHash } from "node:crypto";
import type { AssistantStore, KbDocInput } from "./store";
import { buildKnowledgeCorpus } from "./corpus";
import type { AssistantAudience, DocCitation, ProviderCandidate } from "./types";

const RRF_K = 60;

export function deterministicPointUuid(key: string): string {
  const hex = createHash("sha256").update(key).digest("hex").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = "8";
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20, 32).join("")}`;
}

export function qdrantBaseUrl(): string | null {
  const url = process.env.QDRANT_URL?.trim();
  return url ? url.replace(/\/+$/, "") : null;
}

export interface EmbeddingUsage {
  provider: string;
  model: string;
  keyTier: "free" | "paid";
  promptTokens: number;
  totalTokens: number;
}

export async function embedTexts(
  texts: string[],
  candidates: ProviderCandidate[] = [],
  signal?: AbortSignal,
): Promise<{ vectors: number[][]; dim: number; usage?: EmbeddingUsage } | null> {
  if (!texts.length) return null;
  const bounded = texts.map((t) => t.slice(0, 8_000));
  const fallbackPromptTokens = Math.max(1, Math.ceil(bounded.reduce((n, t) => n + t.length, 0) / 4));

  for (const c of candidates) {
    if (c.provider === "openai" && c.apiKey) {
      try {
        const res = await fetch("https://api.openai.com/v1/embeddings", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${c.apiKey}`,
          },
          body: JSON.stringify({ model: "text-embedding-3-small", input: bounded }),
          signal: signal ?? AbortSignal.timeout(8_000),
        });
        if (!res.ok) continue;
        const json = (await res.json()) as {
          data?: Array<{ embedding: number[] }>;
          usage?: { prompt_tokens?: number; total_tokens?: number };
        };
        const vectors = json.data?.map((d) => d.embedding) ?? [];
        if (vectors.length === bounded.length && vectors[0]?.length) {
          const promptTokens = json.usage?.prompt_tokens ?? json.usage?.total_tokens ?? fallbackPromptTokens;
          const totalTokens = json.usage?.total_tokens ?? promptTokens;
          return {
            vectors,
            dim: vectors[0].length,
            usage: {
              provider: "openai",
              model: "text-embedding-3-small",
              keyTier: c.keyTier,
              promptTokens,
              totalTokens,
            },
          };
        }
      } catch {
        // try next embedding-capable key
      }
    }
    if (c.provider === "gemini" && c.apiKey) {
      try {
        const vectors: number[][] = [];
        for (const text of bounded) {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(c.apiKey)}`;
          const res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ model: "models/text-embedding-004", content: { parts: [{ text }] } }),
            signal: signal ?? AbortSignal.timeout(8_000),
          });
          if (!res.ok) break;
          const json = (await res.json()) as { embedding?: { values?: number[] } };
          if (!json.embedding?.values?.length) break;
          vectors.push(json.embedding.values);
        }
        if (vectors.length === bounded.length && vectors[0]?.length) {
          return {
            vectors,
            dim: vectors[0].length,
            usage: {
              provider: "gemini",
              model: "text-embedding-004",
              keyTier: c.keyTier,
              promptTokens: fallbackPromptTokens,
              totalTokens: fallbackPromptTokens,
            },
          };
        }
      } catch {
        // try next embedding-capable key
      }
    }
  }
  return null;
}

function buildQdrantFilter(filter: {
  audience: AssistantAudience;
  organizationId?: string | null;
  projectIds?: string[];
}): Record<string, unknown> {
  if (filter.audience === "admin") {
    return {
      should: [
        { key: "scope", match: { value: "global" } },
        ...(filter.organizationId
          ? [{ key: "organizationId", match: { value: filter.organizationId } }]
          : []),
      ],
    };
  }

  const orgScopeFilter = filter.organizationId
    ? {
        must: [
          { key: "scope", match: { value: "org" } },
          { key: "organizationId", match: { value: filter.organizationId } },
          filter.projectIds?.length
            ? {
                should: [
                  { is_empty: { key: "projectId" } },
                  { key: "projectId", match: { any: filter.projectIds } },
                ],
              }
            : { is_empty: { key: "projectId" } },
        ],
      }
    : null;

  return {
    must: [
      { key: "audience", match: { any: ["org", "both"] } },
      {
        should: [
          { key: "scope", match: { value: "global" } },
          ...(orgScopeFilter ? [orgScopeFilter] : []),
        ],
      },
    ],
  };
}

async function ensureQdrantCollection(baseUrl: string, collection: string, dim: number): Promise<boolean> {
  try {
    const check = await fetch(`${baseUrl}/collections/${collection}`, { signal: AbortSignal.timeout(3_000) });
    if (check.ok) return true;
    const create = await fetch(`${baseUrl}/collections/${collection}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vectors: { size: dim, distance: "Cosine" } }),
      signal: AbortSignal.timeout(4_000),
    });
    return create.ok;
  } catch {
    return false;
  }
}

async function upsertQdrantDocs(
  docs: KbDocInput[],
  candidates: ProviderCandidate[],
  onUsage?: (usage: EmbeddingUsage) => void | Promise<void>,
): Promise<void> {
  const baseUrl = qdrantBaseUrl();
  if (!baseUrl || !docs.length) return;
  const embedded = await embedTexts(
    docs.map((d) => `${d.title}\n${d.content}`),
    candidates,
  );
  if (!embedded) return;
  if (embedded.usage) await onUsage?.(embedded.usage);

  const collection = `resiliencesoft_interview_ai_kb_${embedded.dim}`;
  const ok = await ensureQdrantCollection(baseUrl, collection, embedded.dim);
  if (!ok) return;

  const points = docs.map((d, i) => ({
    id: deterministicPointUuid(d.id),
    vector: embedded.vectors[i],
    payload: {
      docId: d.id,
      scope: d.scope,
      audience: d.audience,
      organizationId: d.organizationId ?? null,
      projectId: d.projectId ?? null,
      source: d.source,
      title: d.title,
      url: d.url,
      snippet: d.content.slice(0, 260),
    },
  }));

  await fetch(`${baseUrl}/collections/${collection}/points?wait=false`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ points }),
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined);
}

async function searchQdrant(
  query: string,
  filter: { audience: AssistantAudience; organizationId?: string | null; projectIds?: string[]; limit?: number },
  candidates: ProviderCandidate[],
  onUsage?: (usage: EmbeddingUsage) => void | Promise<void>,
): Promise<Array<DocCitation & { score: number }>> {
  const baseUrl = qdrantBaseUrl();
  if (!baseUrl || !candidates.length) return [];
  const embedded = await embedTexts([query], candidates);
  if (!embedded) return [];
  if (embedded.usage) await onUsage?.(embedded.usage);

  const collection = `resiliencesoft_interview_ai_kb_${embedded.dim}`;
  try {
    const res = await fetch(`${baseUrl}/collections/${collection}/points/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        vector: embedded.vectors[0],
        filter: buildQdrantFilter(filter),
        limit: filter.limit ?? 8,
        with_payload: true,
      }),
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      result?: Array<{ score: number; payload?: Record<string, unknown> }>;
    };
    return (data.result ?? [])
      .filter((r) => r.payload?.docId && r.payload?.title)
      .map((r) => ({
        id: String(r.payload!.docId),
        title: String(r.payload!.title),
        url: String(r.payload!.url ?? "/docs"),
        snippet: String(r.payload!.snippet ?? ""),
        source: (r.payload!.source as DocCitation["source"]) ?? "docs",
        score: r.score,
      }));
  } catch {
    return [];
  }
}

export function reciprocalRankFusion<T extends DocCitation & { score: number }>(
  lists: T[][],
  limit = 6,
): DocCitation[] {
  const scores = new Map<string, { item: T; rrf: number }>();
  for (const list of lists) {
    list.forEach((item, idx) => {
      const add = 1 / (RRF_K + idx + 1);
      const cur = scores.get(item.id);
      if (cur) {
        cur.rrf += add;
      } else {
        scores.set(item.id, { item, rrf: add });
      }
    });
  }
  return Array.from(scores.values())
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, limit)
    .map(({ item }) => ({
      id: item.id,
      title: item.title,
      url: item.url,
      snippet: item.snippet,
      source: item.source,
    }));
}

const g = globalThis as typeof globalThis & { __resiliencesoftInterviewAiKbIndexed?: boolean };

export async function indexGlobalKnowledge(
  store: AssistantStore,
  candidates: ProviderCandidate[] = [],
  force = false,
): Promise<number> {
  const docs = await buildKnowledgeCorpus();
  const changed = store.upsertKbDocs(docs);
  if ((changed > 0 || force || !g.__resiliencesoftInterviewAiKbIndexed) && qdrantBaseUrl() && candidates.length) {
    await upsertQdrantDocs(docs, candidates);
  }
  g.__resiliencesoftInterviewAiKbIndexed = true;
  return changed;
}

export async function indexOrgDocument(
  store: AssistantStore,
  doc: Omit<KbDocInput, "scope" | "audience" | "source"> & { source?: DocCitation["source"] },
  candidates: ProviderCandidate[] = [],
  onUsage?: (usage: EmbeddingUsage) => void | Promise<void>,
): Promise<void> {
  const full: KbDocInput = {
    ...doc,
    scope: "org",
    audience: "org",
    source: doc.source ?? "org_knowledge",
  };
  store.upsertKbDocs([full]);
  await upsertQdrantDocs([full], candidates, onUsage);
}

export async function hybridSearchKnowledge(
  store: AssistantStore,
  query: string,
  filter: { audience: AssistantAudience; organizationId?: string | null; projectIds?: string[]; limit?: number },
  candidates: ProviderCandidate[] = [],
  onUsage?: (usage: EmbeddingUsage) => void | Promise<void>,
): Promise<DocCitation[]> {
  const limit = filter.limit ?? 6;
  const [ftsHits, vecHits] = await Promise.all([
    Promise.resolve(store.searchKbFts(query, { ...filter, limit: limit * 2 })),
    searchQdrant(query, { ...filter, limit: limit * 2 }, candidates, onUsage),
  ]);
  if (!vecHits.length) return ftsHits.slice(0, limit).map(({ id, title, url, snippet, source }) => ({ id, title, url, snippet, source }));
  if (!ftsHits.length) return vecHits.slice(0, limit).map(({ id, title, url, snippet, source }) => ({ id, title, url, snippet, source }));
  return reciprocalRankFusion([vecHits, ftsHits], limit);
}
