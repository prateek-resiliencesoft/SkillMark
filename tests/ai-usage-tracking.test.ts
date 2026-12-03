/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { FAKE_POSTGREST_URL, installFakePostgrest, type FakePostgrest } from "./sec-w4-fake-postgrest";

process.env.POSTGREST_URL = FAKE_POSTGREST_URL;

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";

let recorder: typeof import("@/lib/ai/usage-recorder");
let aggregateMod: typeof import("@/lib/ai/studio/usage-aggregate");
let dashboardMod: typeof import("@/lib/ai/studio/usage-dashboard");
let registryMod: typeof import("@/lib/ai/registry");
let tracingMod: typeof import("@/lib/ai/tracing");
let db: FakePostgrest;

before(async () => {
  recorder = await import("@/lib/ai/usage-recorder");
  aggregateMod = await import("@/lib/ai/studio/usage-aggregate");
  dashboardMod = await import("@/lib/ai/studio/usage-dashboard");
  registryMod = await import("@/lib/ai/registry");
  tracingMod = await import("@/lib/ai/tracing");
});

beforeEach(() => {
  db?.restore();
  db = installFakePostgrest({
    "public.ai_price_fx": [{ id: 1, usdInr: 100, asOf: "2026-12-01" }],
    "public.ai_model_catalog": [
      {
        provider: "groq",
        modelId: "openai/gpt-oss-20b",
        qualityTier: 3,
        inputUsdPerMtok: 0.1,
        outputUsdPerMtok: 0.4,
      },
      {
        provider: "gemini",
        modelId: "gemini-3.6-flash",
        qualityTier: 4,
        inputUsdPerMtok: 0.15,
        outputUsdPerMtok: 0.6,
      },
    ],
    "public.org_integrations": [
      {
        organizationId: ORG_A,
        aiProviders: {
          gemini: { apiKeys: [], keyTiers: [] },
          groq: { apiKeys: [], keyTiers: [] },
        },
      },
    ],
    "public.projects": [
      { id: "proj-a", organizationId: ORG_A },
      { id: "proj-b", organizationId: ORG_B },
    ],
    "public.interviews": [
      { id: "iv-a", projectId: "proj-a" },
      { id: "iv-b", projectId: "proj-b" },
    ],
    "public.sessions": [
      { id: "sess-a", interviewId: "iv-a" },
      { id: "sess-b", interviewId: "iv-b" },
    ],
    "public.ai_runs": [],
  });
});

describe("AI usage tracking & attribution", () => {
  it("deduplicates mid-turn and post-turn Gemini Live usageMetadata and persists round1-voice row", async () => {
    const tracker = new recorder.SessionVoiceUsageTracker({
      organizationId: ORG_A,
      sessionId: "sess-a",
      flow: "round1-voice",
      provider: "gemini",
      model: "gemini-3.1-flash-live-preview",
      keyTier: "free",
    });

    // Turn 1: progressive mid-turn updates + final post-turn delta
    tracker.onTurnStart();
    tracker.noteGeminiUsageMetadata({ promptTokenCount: 1000, responseTokenCount: 40 }, true);
    tracker.noteGeminiUsageMetadata({ promptTokenCount: 1000, responseTokenCount: 90 }, true);
    tracker.onTurnEnd();
    tracker.noteGeminiUsageMetadata({ promptTokenCount: 1000, responseTokenCount: 120 }, false);

    // Turn 2: standalone usageMetadata arriving only after turnComplete
    tracker.onTurnStart();
    tracker.onTurnEnd();
    tracker.noteGeminiUsageMetadata({ promptTokenCount: 1400, candidatesTokenCount: 80, thoughtsTokenCount: 20 }, false);

    await tracker.flush("done");

    const rows = db.tables["public.ai_runs"];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].organizationId, ORG_A);
    assert.equal(rows[0].flow, "round1-voice");
    assert.equal(rows[0].status, "done");
    // Prompt: 1000 + 1400 = 2400; Resp: 120 + (80 + 20) = 220 → 2620 total
    assert.equal(rows[0].tokens, 2620);
    assert.deepEqual(rows[0].steps[0].providers, ["gemini"]);
    assert.deepEqual(rows[0].steps[0].models, ["gemini-3.1-flash-live-preview"]);
    assert.equal(rows[0].steps[0].freePromptTokens, 2400);
    assert.equal(rows[0].steps[0].freeCompletionTokens, 220);
  });

  it("falls back to audio/text estimation when voice relay disconnects before usageMetadata arrives", async () => {
    const tracker = new recorder.SessionVoiceUsageTracker({
      organizationId: ORG_A,
      sessionId: "sess-a",
      provider: "gemini",
      model: "gemini-3.1-flash-live-preview",
      keyTier: "free",
    });
    // 10s of 16kHz audio in (320,000 bytes → 250 tok) + 4s of 24kHz audio out (192,000 bytes → 100 tok)
    tracker.noteInputAudioBytes(320_000, 16_000);
    tracker.noteOutputAudioBytes(192_000, 24_000);
    await tracker.flush("done");

    const rows = db.tables["public.ai_runs"];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].tokens, 350);
  });

  it("recovers orphaned round1-summary rows belonging to the org without leaking other orgs", async () => {
    const now = new Date().toISOString();
    db.tables["public.ai_runs"].push(
      {
        id: "run-groq",
        organizationId: ORG_A,
        flow: "question-generation",
        status: "done",
        tokens: 1000,
        startedAt: now,
        endedAt: now,
        error: null,
        subjectType: "project",
        subjectId: "proj-a",
        traceId: null,
        steps: [
          {
            id: "draft",
            node: "draft",
            label: "Drafting",
            status: "done",
            startedAt: 0,
            tokens: 1000,
            promptTokens: 700,
            completionTokens: 300,
            freePromptTokens: 700,
            freeCompletionTokens: 300,
            models: ["openai/gpt-oss-20b"],
          },
        ],
      },
      {
        id: "orphan-a",
        organizationId: null,
        flow: "round1-summary",
        status: "done",
        tokens: 2500,
        startedAt: now,
        endedAt: now,
        error: null,
        subjectType: "session",
        subjectId: "sess-a",
        traceId: null,
        steps: [
          {
            id: "evaluate",
            node: "evaluate",
            label: "Scoring",
            status: "done",
            startedAt: 0,
            tokens: 2500,
            promptTokens: 2000,
            completionTokens: 500,
            freePromptTokens: 2000,
            freeCompletionTokens: 500,
            models: ["gemini-3.6-flash"],
          },
        ],
      },
      {
        id: "orphan-b",
        organizationId: null,
        flow: "round1-summary",
        status: "done",
        tokens: 9999,
        startedAt: now,
        endedAt: now,
        error: null,
        subjectType: "session",
        subjectId: "sess-b",
        traceId: null,
        steps: [
          {
            id: "evaluate",
            node: "evaluate",
            label: "Scoring",
            status: "done",
            startedAt: 0,
            tokens: 9999,
            promptTokens: 9000,
            completionTokens: 999,
            models: ["gemini-3.6-flash"],
          },
        ],
      },
    );

    const snap = await dashboardMod.fetchOrgAiUsage(ORG_A, "last30");
    assert.equal(snap.totals.tokens, 3500);
    assert.equal(snap.totals.runs, 2);
    const byProv = Object.fromEntries(snap.byProvider.map((p) => [p.provider, p.tokens]));
    assert.equal(byProv.groq, 1000);
    assert.equal(byProv.gemini, 2500);
    assert.ok(snap.byFlow.some((f) => f.flow === "round1-summary" && f.tokens === 2500));
  });

  it("attributes Groq STT/Qwen models via guessProvider & respects explicit step providers", () => {
    assert.equal(aggregateMod.guessProvider("whisper-large-v3"), "groq");
    assert.equal(aggregateMod.guessProvider("qwen/qwen3.8-27b"), "groq");
    assert.equal(aggregateMod.guessProvider("gemini-3.5-transcribe"), "gemini");

    const range = { start: new Date("2026-12-01"), end: new Date("2026-12-31") };
    const out = aggregateMod.aggregateAiUsage(
      [
        {
          id: "stt-1",
          flow: "transcript-stt",
          status: "done",
          tokens: 500,
          startedAt: "2026-12-02T10:00:00.000Z",
          endedAt: "2026-12-02T10:00:02.000Z",
          error: null,
          subjectType: "session",
          subjectId: "sess-a",
          steps: [
            {
              id: "stt",
              node: "stt",
              label: "STT",
              status: "done",
              startedAt: 0,
              tokens: 500,
              promptTokens: 400,
              completionTokens: 100,
              freePromptTokens: 400,
              freeCompletionTokens: 100,
              models: ["custom-stt-v1"],
              providers: ["groq"],
            },
          ],
        },
      ],
      [],
      100,
      range,
      new Set(["groq"]),
    );
    assert.equal(out.byProvider[0]?.provider, "groq");
    assert.equal(out.byProvider[0]?.tokens, 500);
    assert.equal(out.byFlow[0]?.label, "Recording transcription");
  });

  it("FailoverProvider records standalone direct calls to ai_runs and skips duplicate inserts inside stepUsage", async () => {
    const fakeProvider = {
      id: "gemini",
      name: "Google Gemini",
      models: ["gemini-3.6-flash"],
      defaultModel: "gemini-3.6-flash",
      async generateResponse() {
        return {
          content: '{"ok":true}',
          finishReason: "stop",
          model: "gemini-3.6-flash",
          usage: { promptTokens: 300, completionTokens: 50, totalTokens: 350 },
        };
      },
      async *streamResponse() {
        yield "hello";
      },
    };

    const p = new registryMod.FailoverProvider(
      [{ provider: fakeProvider, model: "gemini-3.6-flash", source: "org", keyIndex: 0, keyTier: "free" }],
      { organizationId: ORG_A, task: "resume", flow: "resume-parse" },
    );

    // 1. Standalone call (outside runGraph / stepUsage) inserts a standalone ai_runs row
    await p.generateResponse({ messages: [{ role: "user", content: "CV text" }] });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(db.tables["public.ai_runs"].length, 1);
    assert.equal(db.tables["public.ai_runs"][0].flow, "resume-parse");
    assert.equal(db.tables["public.ai_runs"][0].tokens, 350);

    // 2. Inside active stepUsage (runGraph node), FailoverProvider must NOT duplicate ai_runs rows
    const stepUsageStore = {
      tokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      paidPromptTokens: 0,
      paidCompletionTokens: 0,
      freePromptTokens: 0,
      freeCompletionTokens: 0,
      calls: 0,
      thinking: [],
      models: new Set<string>(),
    };
    await tracingMod.stepUsage.run(stepUsageStore, async () => {
      await p.generateResponse({ messages: [{ role: "user", content: "inside graph" }] });
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(db.tables["public.ai_runs"].length, 1);
    assert.equal(stepUsageStore.tokens, 350);
  });

  it("records AI Assistant turns into ai_runs so Gemini usage appears in fetchOrgAiUsage", async () => {
    const { AssistantStore } = await import("@/lib/assistant/store");
    const { runAssistantGraph } = await import("@/lib/assistant/graph");
    const store = new AssistantStore(":memory:");
    try {
      const thread = store.createThread({
        userId: "u-a",
        orgId: ORG_A,
        audience: "org",
        selectedProvider: "gemini",
        selectedModel: "gemini-3.6-flash",
      });
      await runAssistantGraph({
        store,
        thread,
        caller: {
          userId: "u-a",
          userName: "Deva",
          platformRole: "USER",
          audience: "org",
          orgId: ORG_A,
          orgRole: "ADMIN",
          orgPlan: "PRO",
          permissions: ["interviews.view"],
          projectIds: ["proj-a"],
        },
        page: { pathname: "/usage", audience: "org", orgId: ORG_A },
        userMessage: "Check workspace usage and token counts",
        candidates: [
          { provider: "gemini", apiKey: "k-gm", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
        ],
        executeRemoteTool: async () => ({ usage: null }),
        llmDeps: {
          invokeProvider: async () => ({
            text: "Usage checked across providers.",
            toolCalls: [],
            usage: { promptTokens: 4000, completionTokens: 250, totalTokens: 4250 },
          }),
        },
        recordUsage: (u) =>
          void recorder.recordAiRun({
            organizationId: u.organizationId,
            flow: "assistant",
            userId: u.userId,
            subject: { type: "assistant_thread", id: u.threadId },
            status: u.status,
            steps: u.steps,
            tokens: u.tokens,
            startedAt: u.startedAt,
            endedAt: u.endedAt,
          }),
      });
      await new Promise((r) => setTimeout(r, 30));
      const snap = await dashboardMod.fetchOrgAiUsage(ORG_A, "last30");
      assert.equal(snap.totals.tokens, 4250);
      assert.equal(snap.byProvider[0]?.provider, "gemini");
      assert.equal(snap.byProvider[0]?.tokens, 4250);
      assert.equal(snap.byFlow[0]?.flow, "assistant");
    } finally {
      store.close();
    }
  });

  it("estimates tokens in tracedGenerate when provider omits usage (both stepUsage and standalone FailoverProvider)", async () => {
    const noUsageProvider = {
      id: "gemini",
      name: "Google Gemini",
      models: ["gemini-3.6-flash"],
      defaultModel: "gemini-3.6-flash",
      async generateResponse() {
        return {
          content: '{"items":["Q1","Q2","Q3"]}',
          finishReason: "stop",
          model: "gemini-3.6-flash",
        };
      },
      async *streamResponse() {
        yield "ok";
      },
    };

    const p = new registryMod.FailoverProvider(
      [{ provider: noUsageProvider, model: "gemini-3.6-flash", source: "org", keyIndex: 0, keyTier: "free" }],
      { organizationId: ORG_A, task: "resume", flow: "resume-parse" },
    );

    const stepUsageStore = {
      tokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      paidPromptTokens: 0,
      paidCompletionTokens: 0,
      freePromptTokens: 0,
      freeCompletionTokens: 0,
      calls: 0,
      thinking: [],
      models: new Set<string>(),
    };
    await tracingMod.stepUsage.run(stepUsageStore, async () => {
      await p.generateResponse({ messages: [{ role: "user", content: "A".repeat(40) }] });
    });
    assert.ok(stepUsageStore.promptTokens >= 10);
    assert.ok(stepUsageStore.completionTokens >= 6);
    assert.equal(stepUsageStore.freePromptTokens, stepUsageStore.promptTokens);
    assert.equal(stepUsageStore.freeCompletionTokens, stepUsageStore.completionTokens);
    assert.equal(db.tables["public.ai_runs"].length, 0);

    await p.generateResponse({ messages: [{ role: "user", content: "B".repeat(40) }] });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(db.tables["public.ai_runs"].length, 1);
    assert.ok(db.tables["public.ai_runs"][0].tokens >= 16);
    assert.deepEqual(db.tables["public.ai_runs"][0].steps[0].providers, ["gemini"]);
  });

  it("attributes mixed-provider multi-step runs cleanly across Gemini and Groq in byProvider/byModel/byFlow", () => {
    const range = { start: new Date("2026-12-01"), end: new Date("2026-12-31") };
    const out = aggregateMod.aggregateAiUsage(
      [
        {
          id: "mixed-qgen",
          flow: "question-generation",
          status: "done",
          tokens: 1800,
          startedAt: "2026-12-02T12:00:00.000Z",
          endedAt: "2026-12-02T12:00:05.000Z",
          error: null,
          subjectType: "project",
          subjectId: "proj-a",
          steps: [
            {
              id: "extract_context",
              node: "extract_context",
              label: "Reading JD & company context",
              status: "done",
              startedAt: 0,
              tokens: 600,
              promptTokens: 500,
              completionTokens: 100,
              freePromptTokens: 500,
              freeCompletionTokens: 100,
              models: ["gemini-3.6-flash"],
            },
            {
              id: "draft",
              node: "draft",
              label: "Drafting questions",
              status: "done",
              startedAt: 0,
              tokens: 1200,
              promptTokens: 800,
              completionTokens: 400,
              freePromptTokens: 800,
              freeCompletionTokens: 400,
              models: ["openai/gpt-oss-20b"],
            },
          ],
        },
      ],
      [],
      100,
      range,
      new Set(["gemini", "groq"]),
    );
    const byProv = Object.fromEntries(out.byProvider.map((p) => [p.provider, p.tokens]));
    assert.equal(byProv.gemini, 600);
    assert.equal(byProv.groq, 1200);
    assert.equal(out.byModel.find((m) => m.modelId === "gemini-3.6-flash")?.tokens, 600);
    assert.equal(out.byModel.find((m) => m.modelId === "openai/gpt-oss-20b")?.tokens, 1200);
    assert.equal(out.byFlow[0]?.flow, "question-generation");
    assert.equal(out.byFlow[0]?.tokens, 1800);
  });

  it("flushes assistant partial error usage and awaits usage recording before emitting done", async () => {
    const { AssistantStore } = await import("@/lib/assistant/store");
    const { runAssistantGraph } = await import("@/lib/assistant/graph");
    const store = new AssistantStore(":memory:");
    try {
      const thread = store.createThread({
        userId: "u-a",
        orgId: ORG_A,
        audience: "org",
        selectedProvider: "gemini",
        selectedModel: "gemini-3.6-flash",
      });
      let recordedBeforeDone = false;
      let flushPromise: Promise<void> | null = null;
      await runAssistantGraph({
        store,
        thread,
        caller: {
          userId: "u-a",
          userName: "Deva",
          platformRole: "USER",
          audience: "org",
          orgId: ORG_A,
          orgRole: "ADMIN",
          orgPlan: "PRO",
          permissions: ["interviews.view"],
          projectIds: ["proj-a"],
        },
        page: { pathname: "/usage", audience: "org", orgId: ORG_A },
        userMessage: "Explain interview scoring",
        candidates: [
          { provider: "gemini", apiKey: "k-gm", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
        ],
        executeRemoteTool: async () => ({}),
        llmDeps: {
          invokeProvider: async () => ({
            text: "Scoring combines rubric competencies.",
            toolCalls: [],
            usage: { promptTokens: 200, completionTokens: 50, totalTokens: 250 },
          }),
        },
        emit: (ev) => {
          if (ev.type === "done") recordedBeforeDone = db.tables["public.ai_runs"].length === 1;
        },
        recordUsage: async (u) => {
          await new Promise((r) => setTimeout(r, 15));
          flushPromise = recorder.recordAiRun({
            organizationId: u.organizationId,
            flow: "assistant",
            userId: u.userId ?? null,
            subject: { type: "assistant_thread", id: u.threadId },
            status: u.status,
            steps: u.steps,
            tokens: u.tokens,
            error: u.error ?? null,
            startedAt: u.startedAt,
            endedAt: u.endedAt,
          }).then(() => undefined);
          await flushPromise;
        },
      });
      assert.equal(recordedBeforeDone, true);

      let stepCalls = 0;
      await assert.rejects(
        () =>
          runAssistantGraph({
            store,
            thread,
            caller: {
              userId: "u-a",
              userName: "Deva",
              platformRole: "USER",
              audience: "org",
              orgId: ORG_A,
              orgRole: "ADMIN",
              orgPlan: "PRO",
              permissions: ["interviews.view"],
              projectIds: ["proj-a"],
            },
            page: { pathname: "/usage", audience: "org", orgId: ORG_A },
            userMessage: "Check error recovery",
            candidates: [
              { provider: "gemini", apiKey: "k-gm", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
            ],
            executeRemoteTool: async () => {
              throw new Error("downstream boom");
            },
            llmDeps: {
              invokeProvider: async () => {
                stepCalls++;
                if (stepCalls === 1) {
                  return {
                    text: "",
                    toolCalls: [{ id: "tc1", name: "list_interviews", args: {} }],
                    usage: { promptTokens: 150, completionTokens: 30, totalTokens: 180 },
                  };
                }
                throw new Error("provider failure on step 2");
              },
            },
            recordUsage: async (u) => {
              await recorder.recordAiRun({
                organizationId: u.organizationId,
                flow: "assistant",
                userId: u.userId ?? null,
                subject: { type: "assistant_thread", id: u.threadId },
                status: u.status,
                steps: u.steps,
                tokens: u.tokens,
                error: u.error ?? null,
                startedAt: u.startedAt,
                endedAt: u.endedAt,
              });
            },
          }),
        /provider failure on step 2/,
      );
      assert.equal(db.tables["public.ai_runs"].length, 2);
      assert.equal(db.tables["public.ai_runs"][1].status, "error");
      assert.equal(db.tables["public.ai_runs"][1].tokens, 180);
    } finally {
      store.close();
    }
  });
});
