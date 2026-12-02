import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AssistantStore } from "@/lib/assistant/store";
import { buildKnowledgeCorpus } from "@/lib/assistant/corpus";
import { hybridSearchKnowledge, indexGlobalKnowledge, reciprocalRankFusion } from "@/lib/assistant/knowledge";

describe("assistant corpus & hybrid knowledge RAG", () => {
  it("extracts in-app docs, OpenAPI operations, and admin runbooks cleanly", async () => {
    const corpus = await buildKnowledgeCorpus();
    assert.ok(corpus.length >= 20, `expected >= 20 KB entries, got ${corpus.length}`);
    assert.ok(corpus.some((d) => d.source === "docs" && d.url.startsWith("/docs/")));
    assert.ok(corpus.some((d) => d.source === "api" && d.url.startsWith("/developers")));
    assert.ok(corpus.some((d) => d.source === "runbook" && d.audience === "admin"));
  });

  it("combines Qdrant vector hits and FTS5 BM25 hits via RRF and degrades to FTS5 when offline", async () => {
    const store = new AssistantStore(":memory:");
    try {
      await indexGlobalKnowledge(store);

      // Pure FTS5 fallback (no embedding candidates / Qdrant disabled).
      const ftsOnly = await hybridSearchKnowledge(
        store,
        "how do inbound webhooks work",
        { audience: "org", organizationId: "org1", projectIds: ["p1"], limit: 5 },
      );
      assert.ok(ftsOnly.length >= 1);
      assert.ok(ftsOnly.some((c) => c.url.includes("/docs/") || c.title.toLowerCase().includes("webhook")));

      // Verify admin runbooks stay excluded for org staff and visible for platform admins.
      const orgErrorHits = await hybridSearchKnowledge(
        store,
        "Loki server logs hostHealth admin",
        { audience: "org", organizationId: "org1", projectIds: ["p1"], limit: 5 },
      );
      assert.equal(orgErrorHits.some((c) => c.source === "runbook" && c.url.startsWith("/admin/")), false);

      const adminErrorHits = await hybridSearchKnowledge(
        store,
        "Loki server logs hostHealth admin",
        { audience: "admin", limit: 5 },
      );
      assert.ok(adminErrorHits.some((c) => c.source === "runbook" && c.url.startsWith("/admin/")));

      // Verify RRF combines ranking cleanly (shared hit boosts above single-source hit).
      const fused = reciprocalRankFusion([
        [
          { id: "a", title: "A", url: "/a", snippet: "a", source: "docs", score: 0.9 },
          { id: "b", title: "B", url: "/b", snippet: "b", source: "docs", score: 0.7 },
        ],
        [
          { id: "b", title: "B", url: "/b", snippet: "b", source: "docs", score: 0.95 },
          { id: "c", title: "C", url: "/c", snippet: "c", source: "docs", score: 0.8 },
        ],
      ]);
      assert.equal(fused[0].id, "b");
    } finally {
      store.close();
    }
  });
});
