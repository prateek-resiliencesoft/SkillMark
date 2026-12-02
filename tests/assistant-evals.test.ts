import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { extractRouteEntities } from "@/components/assistant/assistant-provider";
import { runAssistantGraph } from "@/lib/assistant/graph";
import { AssistantStore } from "@/lib/assistant/store";
import type { AssistantCallerContext, ProviderCandidate } from "@/lib/assistant/types";

const ORG_CALLER: AssistantCallerContext = {
  userId: "eval-u1",
  platformRole: "USER",
  audience: "org",
  orgId: "org-eval",
  orgRole: "ADMIN",
  orgPlan: "PRO",
  permissions: ["interviews.view", "interviews.create", "batches.view", "batches.manage", "sessions.view"],
  projectIds: ["11111111-1111-4111-8111-111111111111"],
};

const CANDIDATES: ProviderCandidate[] = [
  { provider: "gemini", apiKey: "eval-key", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
];

describe("assistant golden evals & security isolation", () => {
  it("routes entity IDs cleanly from ResilienceSoft Interview AI URLs", () => {
    assert.deepEqual(extractRouteEntities("/interviews/11111111-1111-4111-8111-111111111111/edit/sessions", "?session=22222222-2222-4222-8222-222222222222"), {
      interviewId: "11111111-1111-4111-8111-111111111111",
      sessionId: "22222222-2222-4222-8222-222222222222",
    });
    assert.deepEqual(extractRouteEntities("/batches/33333333-3333-4333-8333-333333333333"), {
      batchId: "33333333-3333-4333-8333-333333333333",
    });
    assert.deepEqual(extractRouteEntities("/admin/organizations/44444444-4444-4444-8444-444444444444"), {
      adminOrgId: "44444444-4444-4444-8444-444444444444",
    });
  });

  it("answers docs questions with clickable citations via meta search_docs", async () => {
    const store = new AssistantStore(":memory:");
    try {
      const thread = store.createThread({ userId: "eval-u1", orgId: "org-eval", audience: "org" });
      let turn = 0;
      const out = await runAssistantGraph({
        store,
        thread,
        caller: ORG_CALLER,
        page: { pathname: "/integrations", audience: "org", orgId: "org-eval" },
        userMessage: "How do inbound candidate webhooks work?",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async () => {
            turn++;
            if (turn === 1) {
              return {
                text: "",
                toolCalls: [{ id: "tc-doc", name: "search_docs", args: { query: "inbound webhook", limit: 3 } }],
                usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
              };
            }
            return {
              text: "Configure `X-Webhook-Secret` under [Integrations](/integrations).",
              toolCalls: [],
              usage: { promptTokens: 80, completionTokens: 25, totalTokens: 105 },
            };
          },
        },
      });
      assert.ok((out.assistantMessage.citations?.length ?? 0) >= 1);
      assert.match(out.assistantMessage.content, /\/integrations/);
    } finally {
      store.close();
    }
  });

  it("never mounts AssistantProvider or AssistantDrawer inside candidate/public interview pages", () => {
    const candidateFiles = [
      "src/app/layout.tsx",
      "src/app/i/[slug]/page.tsx",
      "src/app/i/invite/[token]/page.tsx",
      "src/app/r2/c/[token]/page.tsx",
      "src/app/f/[formId]/page.tsx",
    ];
    for (const file of candidateFiles) {
      const src = readFileSync(file, "utf8");
      assert.equal(src.includes("AssistantProvider"), false, `${file} must never mount AssistantProvider`);
      assert.equal(src.includes("AssistantDrawer"), false, `${file} must never mount AssistantDrawer`);
    }
    assert.match(readFileSync("src/components/layout/sidebar.tsx", "utf8"), /AssistantProvider/);
    assert.match(readFileSync("src/components/admin/admin-shell.tsx", "utf8"), /AssistantProvider/);
  });
});
