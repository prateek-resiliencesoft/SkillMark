import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AssistantStore } from "@/lib/assistant/store";
import { hybridSearchKnowledge, indexGlobalKnowledge } from "@/lib/assistant/knowledge";

const FILTER = { audience: "org" as const, organizationId: "org1", projectIds: ["p1"], limit: 5 };

// Each question must surface the matching in-app docs article so the assistant can answer and cite it.
const CASES: Array<[question: string, urlPrefix: string]> = [
  ["how do I upload CVs to create a batch", "/docs/managing-candidates/batches-and-bulk-cv-imports"],
  ["send invites by WhatsApp and email link validity", "/docs/managing-candidates/sending-invites-email-whatsapp"],
  ["how do I admit a candidate in Round 2 live room copilot", "/docs/round-two/"],
  ["keyboard shortcut to open the AI assistant", "/docs/ai-assistant/using-the-ai-assistant"],
  ["what permissions does the batch operator preset have", "/docs/teams-organizations/access-and-permissions"],
  ["add backup keys for Gemini failover free or paid", "/docs/ai-settings/ai-providers-keys-and-failover"],
  ["candidate mobile browser mode disqualified third violation", "/docs/"],
];

describe("assistant answers from /docs", () => {
  it("retrieves the right docs article for product questions", async () => {
    const store = new AssistantStore(":memory:");
    try {
      await indexGlobalKnowledge(store);
      for (const [question, urlPrefix] of CASES) {
        const hits = await hybridSearchKnowledge(store, question, FILTER);
        assert.ok(
          hits.some((h) => h.url.startsWith(urlPrefix)),
          `"${question}" should cite ${urlPrefix}, got: ${hits.map((h) => h.url).join(", ")}`,
        );
      }
    } finally {
      store.close();
    }
  });

  it("uses the ResilienceSoft Interview AI product name in the docs", async () => {
    const store = new AssistantStore(":memory:");
    try {
      await indexGlobalKnowledge(store);
      const hits = await hybridSearchKnowledge(store, "what is ResilienceSoft Interview AI", FILTER);
      assert.ok(hits.length > 0);
      assert.ok(hits.every((h) => !/skillmark/i.test(h.title + h.snippet)));
    } finally {
      store.close();
    }
  });
});
