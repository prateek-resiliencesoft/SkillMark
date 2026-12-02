import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { confirmPendingAction, isSmallTalk, runAssistantGraph } from "@/lib/assistant/graph";
import { AssistantStore } from "@/lib/assistant/store";
import type { AssistantCallerContext, AssistantSseEvent, ProviderCandidate } from "@/lib/assistant/types";

const CALLER: AssistantCallerContext = {
  userId: "u1",
  userName: "Priya",
  platformRole: "USER",
  audience: "org",
  orgId: "org1",
  orgRole: "ADMIN",
  orgPlan: "PRO",
  permissions: ["interviews.view", "batches.view", "batches.manage", "candidates.manage"],
  projectIds: ["11111111-1111-4111-8111-111111111111"],
};

const CANDIDATES: ProviderCandidate[] = [
  { provider: "groq", apiKey: "k-groq", model: "llama-3.3-70b-versatile", keyTier: "free", keyIndex: 0 },
];

describe("assistant LangGraph orchestrator", () => {
  it("runs meta/read tools automatically, emits live ReasoningSteps, and pauses on write Confirmation Card", async () => {
    const store = new AssistantStore(":memory:");
    try {
      const thread = store.createThread({ userId: "u1", orgId: "org1", audience: "org", selectedProvider: "groq", selectedModel: "llama-3.3-70b-versatile" });
      let stepCall = 0;
      const events: AssistantSseEvent[] = [];

      const out = await runAssistantGraph(
        {
          store,
          thread,
          caller: CALLER,
          page: { pathname: "/batches", audience: "org", orgId: "org1", projectId: "11111111-1111-4111-8111-111111111111" },
          userMessage: "Create a MERN batch for Priyanshu using our Flutter interview.",
          candidates: CANDIDATES,
          attachments: [
            {
              id: "att1",
              name: "Priyanshu.pdf",
              mime: "application/pdf",
              sizeBytes: 4200,
              kind: "cv",
              parsedProfile: { name: "Priyanshu Ghosh", email: "p@example.com", skills: ["React", "Node.js"] },
            },
          ],
          emit: (e) => events.push(e),
          executeRemoteTool: async (name) => {
            if (name === "list_interviews") {
              return { interviews: [{ id: "22222222-2222-4222-8222-222222222222", title: "MERN Stack Dev" }] };
            }
            if (name === "create_batch_from_cvs") {
              return { batchId: "33333333-3333-4333-8333-333333333333", createdCount: 1, url: "/batches/33333333-3333-4333-8333-333333333333" };
            }
            throw new Error(`Unexpected tool: ${name}`);
          },
          llmDeps: {
            invokeProvider: async () => {
              stepCall++;
              if (stepCall === 1) {
                return {
                  text: "",
                  toolCalls: [{ id: "tc1", name: "list_interviews", args: { search: "MERN" } }],
                  usage: { promptTokens: 40, completionTokens: 15, totalTokens: 55 },
                };
              }
              return {
                text: "I found the MERN Stack Dev interview and prepared the batch creation card below.",
                toolCalls: [
                  {
                    id: "tc2",
                    name: "create_batch_from_cvs",
                    args: {
                      projectId: "11111111-1111-4111-8111-111111111111",
                      interviewId: "22222222-2222-4222-8222-222222222222",
                      batchName: "MERN Priyanshu Cohort",
                      candidates: [{ name: "Priyanshu Ghosh", email: "p@example.com", attachmentId: "att1" }],
                    },
                  },
                ],
                usage: { promptTokens: 80, completionTokens: 35, totalTokens: 115 },
              };
            },
          },
        },
      );

      assert.ok(out.assistantMessage.pendingAction, "Write tool must emit a confirmation card instead of auto-executing");
      assert.equal(out.assistantMessage.pendingAction?.status, "pending");
      assert.ok(events.some((e) => e.type === "step" && e.step.label.includes("Fetching interviews")));
      assert.ok(events.some((e) => e.type === "confirmation_required"));

      // Approve the action and verify atomic execution + audit log + replay protection.
      const approved = await confirmPendingAction({
        store,
        actionId: out.assistantMessage.pendingAction!.actionId,
        decision: "approve",
        caller: CALLER,
        executeRemoteTool: async (name) => ({
          ok: true,
          tool: name,
          batchId: "33333333-3333-4333-8333-333333333333",
          url: "/batches/33333333-3333-4333-8333-333333333333",
        }),
      });
      assert.equal(approved.action.status, "executed");
      assert.equal(approved.action.result?.batchId, "33333333-3333-4333-8333-333333333333");

      const audits = store.listToolAudits("org1", 10);
      assert.ok(audits.some((a) => a.toolName === "create_batch_from_cvs" && a.status === "ok"));

      await assert.rejects(
        () =>
          confirmPendingAction({
            store,
            actionId: out.assistantMessage.pendingAction!.actionId,
            decision: "approve",
            caller: CALLER,
            executeRemoteTool: async () => ({}),
          }),
        /already/i,
      );
    } finally {
      store.close();
    }
  });

  it("auto-compacts earlier messages when conversation exceeds message limit", async () => {
    const store = new AssistantStore(":memory:");
    try {
      const thread = store.createThread({ userId: "u1", orgId: "org1", audience: "org", selectedProvider: "groq", selectedModel: "llama-3.3-70b-versatile" });
      for (let i = 0; i < 17; i++) {
        store.appendMessage(thread.id, { role: i % 2 === 0 ? "user" : "assistant", content: `Turn ${i}`, tokens: 50 });
      }
      let sawSummaryPrompt = false;
      const out = await runAssistantGraph({
        store,
        thread,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "What did we discuss earlier?",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async (_c, req) => {
            if (req.messages[0]?.role === "user" && req.messages[0].content.includes("Summarize the earlier assistant conversation")) {
              sawSummaryPrompt = true;
              return { text: "Rolling summary: discussed turns 0..11.", toolCalls: [], usage: { promptTokens: 60, completionTokens: 20, totalTokens: 80 } };
            }
            return { text: "All compacted cleanly!", toolCalls: [], usage: { promptTokens: 40, completionTokens: 10, totalTokens: 50 } };
          },
        },
      });
      assert.equal(sawSummaryPrompt, true);
      assert.ok((out.thread.rollingSummary ?? "").includes("Rolling summary"));
      assert.ok(out.thread.compactedCount >= 10);
    } finally {
      store.close();
    }
  });
});

describe("assistant small-talk fast path", () => {
  it("skips tools only for greetings and acknowledgements", () => {
    for (const m of ["hey", "Hi!", "hello", "thanks", "ok", "good morning"]) assert.equal(isSmallTalk(m), true, m);
    for (const m of ["hey show my sessions", "check ai setup", "summarize recent sessions"]) assert.equal(isSmallTalk(m), false, m);
    assert.equal(isSmallTalk("hey", true), false);
  });
});
