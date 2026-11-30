import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  estimateUsdFromIoTokens,
  estimateWorkloadUsd,
  usdToInr,
  formatInr,
} from "@/lib/ai/studio/pricing";
import { estimateUsdForTokens } from "@/lib/ai/studio/usage-aggregate";
import { rankModelsForTask, suggestionStrip } from "@/lib/ai/studio/suitability";

describe("pricing helpers", () => {
  it("estimates text workload and converts to INR", () => {
    const usd = estimateWorkloadUsd(
      { inputUsdPerMtok: 0.15, outputUsdPerMtok: 0.6 },
      { kind: "text", inputTokens: 1_000_000, outputTokens: 1_000_000 },
    );
    assert.equal(usd, 0.75);
    assert.equal(usdToInr(usd!, 93), 69.75);
    assert.ok(formatInr(69.75).includes("69"));
  });

  it("prices OpenAI gpt-4o with separate input/output tokens", () => {
    // Official list: $2.50 / $10.00 per 1M
    const usd = estimateUsdFromIoTokens(2_000_000, 500_000, 2.5, 10);
    assert.equal(usd, 2_000_000 / 1_000_000 * 2.5 + 500_000 / 1_000_000 * 10);
    assert.equal(usd, 10);
  });

  it("falls back to 70/30 when only total tokens known", () => {
    const withIo = estimateUsdForTokens(1000, 0.15, 0.6, 700, 300);
    const guessed = estimateUsdForTokens(1000, 0.15, 0.6);
    assert.equal(withIo, guessed);
  });
});

describe("paid-key-only usage cost", () => {
  it("charges only paid tokens; free-tier tokens are ₹0", async () => {
    const { aggregateAiUsage } = await import("@/lib/ai/studio/usage-aggregate");
    const catalog = [
      {
        provider: "openai" as const,
        modelId: "gpt-4o-mini",
        qualityTier: 3,
        inputUsdPerMtok: 0.15,
        outputUsdPerMtok: 0.6,
      },
    ];
    const range = { start: new Date("2026-11-01"), end: new Date("2026-11-30") };
    const out = aggregateAiUsage(
      [
        {
          id: "1",
          flow: "round1-summary",
          status: "done",
          tokens: 2000,
          startedAt: "2026-11-15T10:00:00.000Z",
          endedAt: "2026-11-15T10:00:01.000Z",
          error: null,
          subjectType: null,
          subjectId: null,
          steps: [
            {
              id: "a",
              node: "a",
              label: "a",
              status: "done",
              startedAt: 0,
              tokens: 2000,
              promptTokens: 1000,
              completionTokens: 1000,
              paidPromptTokens: 500,
              paidCompletionTokens: 500,
              freePromptTokens: 500,
              freeCompletionTokens: 500,
              models: ["gpt-4o-mini"],
            },
          ],
        },
      ],
      catalog,
      100,
      range,
    );
    // Paid 500 in + 500 out at 0.15 / 0.6 per MTok → USD = 0.000375
    assert.ok(out.totals.estimateUsd != null);
    assert.ok(Math.abs(out.totals.estimateUsd! - 0.000375) < 1e-9);
    assert.equal(out.totals.paidTokens, 1000);
    assert.equal(out.totals.freeTokens, 1000);
    assert.equal(out.byModel[0]?.estimateInrLabel, "₹0.04");
  });

  it("free-key-only usage shows tokens but no ₹ / rates", async () => {
    const { aggregateAiUsage } = await import("@/lib/ai/studio/usage-aggregate");
    const catalog = [
      {
        provider: "gemini" as const,
        modelId: "gemini-2.0-flash",
        qualityTier: 3,
        inputUsdPerMtok: 0.1,
        outputUsdPerMtok: 0.4,
      },
    ];
    const range = { start: new Date("2026-11-01"), end: new Date("2026-11-30") };
    const out = aggregateAiUsage(
      [
        {
          id: "free-1",
          flow: "round1-summary",
          status: "done",
          tokens: 2000,
          startedAt: "2026-11-15T10:00:00.000Z",
          endedAt: "2026-11-15T10:00:01.000Z",
          error: null,
          subjectType: null,
          subjectId: null,
          steps: [
            {
              id: "a",
              node: "a",
              label: "a",
              status: "done",
              startedAt: 0,
              tokens: 2000,
              promptTokens: 1000,
              completionTokens: 1000,
              freePromptTokens: 1000,
              freeCompletionTokens: 1000,
              models: ["gemini-2.0-flash"],
            },
          ],
        },
      ],
      catalog,
      100,
      range,
    );
    assert.equal(out.totals.paidTokens, 0);
    assert.equal(out.totals.freeTokens, 2000);
    assert.equal(out.totals.estimateUsd, null);
    assert.equal(out.totals.estimateInrLabel, "₹ —");
    assert.equal(out.byModel[0]?.paidTokens, 0);
    assert.equal(out.byModel[0]?.freeTokens, 2000);
    assert.equal(out.byModel[0]?.inputUsdPerMtok, null);
    assert.equal(out.byModel[0]?.estimateInrLabel, "—");
    assert.equal(out.byFlow[0]?.estimateInrLabel, "—");
    assert.equal(out.recent[0]?.estimateInrLabel, "—");
    assert.equal(out.recent[0]?.paidTokens, 0);
  });

  it("live Free badges force tokens-only for any provider (incl. stored paid* / legacy)", async () => {
    const { aggregateAiUsage } = await import("@/lib/ai/studio/usage-aggregate");
    const catalog = [
      {
        provider: "groq" as const,
        modelId: "llama-3.3-70b-versatile",
        qualityTier: 3,
        inputUsdPerMtok: 0.59,
        outputUsdPerMtok: 0.79,
      },
      {
        provider: "gemini" as const,
        modelId: "gemini-2.0-flash",
        qualityTier: 3,
        inputUsdPerMtok: 0.1,
        outputUsdPerMtok: 0.4,
      },
      {
        provider: "openai" as const,
        modelId: "gpt-4o-mini",
        qualityTier: 3,
        inputUsdPerMtok: 0.15,
        outputUsdPerMtok: 0.6,
      },
    ];
    const range = { start: new Date("2026-11-01"), end: new Date("2026-11-30") };
    const runs = [
      {
        id: "legacy-groq",
        flow: "round1-summary",
        status: "done",
        tokens: 1000,
        startedAt: "2026-11-15T10:00:00.000Z",
        endedAt: "2026-11-15T10:00:01.000Z",
        error: null,
        subjectType: null,
        subjectId: null,
        steps: [
          {
            id: "a",
            node: "a",
            label: "a",
            status: "done" as const,
            startedAt: 0,
            tokens: 1000,
            promptTokens: 700,
            completionTokens: 300,
            models: ["llama-3.3-70b-versatile"],
          },
        ],
      },
      {
        id: "paid-fields-gemini",
        flow: "round1-summary",
        status: "done",
        tokens: 500,
        startedAt: "2026-11-16T10:00:00.000Z",
        endedAt: "2026-11-16T10:00:01.000Z",
        error: null,
        subjectType: null,
        subjectId: null,
        steps: [
          {
            id: "b",
            node: "b",
            label: "b",
            status: "done" as const,
            startedAt: 0,
            tokens: 500,
            promptTokens: 250,
            completionTokens: 250,
            paidPromptTokens: 250,
            paidCompletionTokens: 250,
            models: ["gemini-2.0-flash"],
          },
        ],
      },
      {
        id: "still-paid-openai",
        flow: "round1-summary",
        status: "done",
        tokens: 200,
        startedAt: "2026-11-17T10:00:00.000Z",
        endedAt: "2026-11-17T10:00:01.000Z",
        error: null,
        subjectType: null,
        subjectId: null,
        steps: [
          {
            id: "c",
            node: "c",
            label: "c",
            status: "done" as const,
            startedAt: 0,
            tokens: 200,
            promptTokens: 100,
            completionTokens: 100,
            paidPromptTokens: 100,
            paidCompletionTokens: 100,
            models: ["gpt-4o-mini"],
          },
        ],
      },
    ];

    // Badges: groq + gemini all Free; openai stays Paid → only openai gets ₹.
    const out = aggregateAiUsage(runs, catalog, 100, range, new Set(["groq", "gemini"]));
    const byProv = Object.fromEntries(out.byModel.map((m) => [m.provider, m]));
    assert.equal(byProv.groq?.paidTokens, 0);
    assert.equal(byProv.groq?.estimateInrLabel, "—");
    assert.equal(byProv.gemini?.paidTokens, 0);
    assert.equal(byProv.gemini?.estimateInrLabel, "—");
    assert.equal(byProv.gemini?.freeTokens, 500);
    assert.ok((byProv.openai?.paidTokens ?? 0) > 0);
    assert.notEqual(byProv.openai?.estimateInrLabel, "—");
    assert.equal(out.totals.freeTokens, 1500);
    assert.equal(out.totals.paidTokens, 200);
  });
});

describe("rankModelsForTask", () => {
  it("filters voice-incapable providers and ranks cheap → best", () => {
    const ranked = rankModelsForTask(
      [
        {
          provider: "anthropic",
          modelId: "claude-sonnet-4-20250514",
          qualityTier: 5,
          inputUsdPerMtok: 3,
          outputUsdPerMtok: 15,
          suitableTasks: ["report", "generate"],
        },
        {
          provider: "gemini",
          modelId: "gemini-live-cheap",
          qualityTier: 3,
          perMinuteUsd: 0.03,
          suitableTasks: ["voice"],
        },
        {
          provider: "openai",
          modelId: "gpt-realtime-1.5",
          qualityTier: 5,
          perMinuteUsd: 0.4,
          suitableTasks: ["voice"],
        },
      ],
      "voice",
      { kind: "audio_min", minutes: 15 },
    );
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].modelId, "gemini-live-cheap");
    assert.equal(ranked[0].rankLabel, "cheap");
    const strip = suggestionStrip(ranked);
    assert.ok(strip.some((m) => m.rankLabel === "cheap"));
    assert.ok(strip.some((m) => m.rankLabel === "best"));
  });
});
