import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { confirmPendingAction, isSmallTalk, isUnclearInput, runAssistantGraph } from "@/lib/assistant/graph";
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

describe("assistant small-talk & unclear-input guards", () => {
  it("skips tools only for greetings and acknowledgements", () => {
    for (const m of ["hey", "Hi!", "hello", "thanks", "ok", "good morning", "👍"]) assert.equal(isSmallTalk(m), true, m);
    for (const m of ["hey show my sessions", "check ai setup", "summarize recent sessions"]) assert.equal(isSmallTalk(m), false, m);
    assert.equal(isSmallTalk("hey", true), false);
  });

  it("flags stray letters, pure punctuation, and repeated chars as unclear", () => {
    for (const m of ["s", "- s", " s ", "...", "???", "---", "sss", "aaaa", "1"]) {
      assert.equal(isUnclearInput(m, false, false), true, m);
    }
    for (const m of ["hi", "ok", "👍", "ai", "cv", "help", "summarize sessions"]) {
      assert.equal(isUnclearInput(m, false, false), false, m);
    }
    assert.equal(isUnclearInput("s", true, false), false);
    assert.equal(isUnclearInput("y", false, true), false);
    assert.equal(isUnclearInput("1", false, true), false);
    assert.equal(isUnclearInput("s", false, true), true);
  });

  it("asks for clarification immediately on stray input like 's' without calling the LLM or returning 'Done.'", async () => {
    const store = new AssistantStore(":memory:");
    try {
      const thread = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      let llmCalls = 0;
      const out = await runAssistantGraph({
        store,
        thread,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "s",
        candidates: CANDIDATES,
        executeRemoteTool: async () => {
          throw new Error("Should not call remote tools");
        },
        llmDeps: {
          invokeProvider: async () => {
            llmCalls++;
            return { text: "unused", toolCalls: [], usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } };
          },
        },
      });
      assert.equal(llmCalls, 0);
      assert.equal(out.steps.length, 0);
      assert.equal(out.assistantMessage.tokens, 0);
      assert.equal(out.thread.title, "New conversation");
      assert.match(out.assistantMessage.content, /didn't understand|clarify/i);
      assert.equal(out.assistantMessage.content.includes("Done."), false);
    } finally {
      store.close();
    }
  });

  it("never outputs bare 'Done.' when model returns empty or 'Done.' — asks to clarify or states specific memory action", async () => {
    const store = new AssistantStore(":memory:");
    try {
      // Case 1: no tools ran and model returned bare "Done."
      const t1 = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      const out1 = await runAssistantGraph({
        store,
        thread: t1,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "asdfgh",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async () => ({
            text: "Done.",
            toolCalls: [],
            usage: { promptTokens: 20, completionTokens: 2, totalTokens: 22 },
          }),
        },
      });
      assert.match(out1.assistantMessage.content, /didn't understand|clarify/i);
      assert.notEqual(out1.assistantMessage.content.trim(), "Done.");

      // Case 2: save_memory ran and follow-up turn returned empty text -> confirms exact memory recorded
      const t2 = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      let step2 = 0;
      const out2 = await runAssistantGraph({
        store,
        thread: t2,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "Remember that we prefer Hindi+English voice mode",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async () => {
            step2++;
            if (step2 === 1) {
              return {
                text: "",
                toolCalls: [{ id: "tc-mem", name: "save_memory", args: { fact: "Prefer Hindi+English voice mode", scope: "org" } }],
                usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
              };
            }
            return {
              text: "",
              toolCalls: [],
              usage: { promptTokens: 50, completionTokens: 0, totalTokens: 50 },
            };
          },
        },
      });
      assert.match(out2.assistantMessage.content, /Recorded and added to memory: "Prefer Hindi\+English voice mode"\./);
      assert.notEqual(out2.assistantMessage.content.trim(), "Done.");

      // Case 3: delete_memory ran and follow-up turn returned "Done." -> confirms memory removal
      const savedMem = store.listMemories({ orgId: "org1", userId: "u1" })[0];
      assert.ok(savedMem);
      const t3 = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      let step3 = 0;
      const out3 = await runAssistantGraph({
        store,
        thread: t3,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "Remove that memory note",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async () => {
            step3++;
            if (step3 === 1) {
              return {
                text: "",
                toolCalls: [{ id: "tc-del", name: "delete_memory", args: { memoryId: savedMem.id } }],
                usage: { promptTokens: 40, completionTokens: 15, totalTokens: 55 },
              };
            }
            return {
              text: "Done.",
              toolCalls: [],
              usage: { promptTokens: 50, completionTokens: 2, totalTokens: 52 },
            };
          },
        },
      });
      assert.equal(out3.assistantMessage.content, "Removed the selected note from memory.");

      // Case 4: read tool ran and follow-up turn returned empty text -> never outputs bare "Done."
      const t4 = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      let step4 = 0;
      const out4 = await runAssistantGraph({
        store,
        thread: t4,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "List my interviews",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({ interviews: [] }),
        llmDeps: {
          invokeProvider: async () => {
            step4++;
            if (step4 === 1) {
              return {
                text: "Checking interviews...",
                toolCalls: [{ id: "tc-iv", name: "list_interviews", args: {} }],
                usage: { promptTokens: 40, completionTokens: 15, totalTokens: 55 },
              };
            }
            return {
              text: "",
              toolCalls: [],
              usage: { promptTokens: 50, completionTokens: 0, totalTokens: 50 },
            };
          },
        },
      });
      assert.match(out4.assistantMessage.content, /didn't return a summary/i);
      assert.notEqual(out4.assistantMessage.content.trim(), "Done.");

      // Case 5: model leaks third-person internal reasoning about "the user's input" -> replaced with direct user-facing clarification
      const t5 = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      const out5 = await runAssistantGraph({
        store,
        thread: t5,
        caller: CALLER,
        page: { pathname: "/dashboard", audience: "org", orgId: "org1" },
        userMessage: "settins",
        candidates: CANDIDATES,
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async () => ({
            text: 'The user\'s input "settins" is unclear, incomplete, or a typo. I need to ask a brief clarifying question instead of executing tools or replying with "Done.".',
            toolCalls: [],
            usage: { promptTokens: 40, completionTokens: 30, totalTokens: 70 },
          }),
        },
      });
      assert.equal(out5.assistantMessage.content.includes("The user's input"), false);
      assert.match(out5.assistantMessage.content, /clarify what you'd like help with/i);
    } finally {
      store.close();
    }
  });
});
