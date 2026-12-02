import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCompactionPrompt,
  computeContextBudgetStatus,
  getModelContextBudget,
  needsCompaction,
  splitForCompaction,
} from "@/lib/assistant/context-budget";
import type { AssistantMessage, AssistantThread } from "@/lib/assistant/types";

function msg(id: string, role: "user" | "assistant", chars: number): AssistantMessage {
  return {
    id,
    threadId: "t1",
    role,
    content: "a".repeat(chars),
    tokens: Math.ceil(chars / 4),
    createdAt: new Date(Date.now() + Number(id.replace(/\D/g, "")) * 1000).toISOString(),
  };
}

describe("assistant context-budget & compaction", () => {
  it("assigns tighter context limits to Groq models and generous budgets to Gemini/Anthropic", () => {
    const groq = getModelContextBudget("groq", "llama-3.3-70b-versatile");
    const gemini = getModelContextBudget("gemini", "gemini-3.6-flash");
    const openai = getModelContextBudget("openai", "gpt-4o");
    assert.ok(groq.compactThresholdTokens < gemini.compactThresholdTokens);
    assert.ok(openai.maxTokens > groq.maxTokens);
  });

  it("triggers compaction when message count or active tokens cross threshold", () => {
    const thread: AssistantThread = {
      id: "t1",
      userId: "u1",
      orgId: "org1",
      audience: "org",
      title: "T",
      selectedProvider: "groq",
      selectedModel: "llama-3.3-70b-versatile",
      rollingSummary: null,
      activeTokens: 0,
      compactedCount: 0,
      createdAt: "",
      updatedAt: "",
    };

    const many = Array.from({ length: 18 }, (_, i) => msg(`m${i + 1}`, i % 2 === 0 ? "user" : "assistant", 40));
    const statusMany = computeContextBudgetStatus(thread, many, 1200);
    assert.equal(needsCompaction(many, statusMany), true);

    const fewHuge = [msg("m1", "user", 60_000), msg("m2", "assistant", 20_000)];
    const statusHuge = computeContextBudgetStatus(thread, fewHuge, 1200);
    assert.equal(needsCompaction(fewHuge, statusHuge), true);

    const fewSmall = [msg("m1", "user", 80), msg("m2", "assistant", 120)];
    const statusSmall = computeContextBudgetStatus(thread, fewSmall, 800);
    assert.equal(needsCompaction(fewSmall, statusSmall), false);
    assert.equal(needsCompaction(fewSmall, statusSmall, true), false); // <= 2 msgs never forcibly compacted away
  });

  it("splits active messages keeping newest turns and preserves prior rollingSummary in compaction prompt", () => {
    const msgs = Array.from({ length: 10 }, (_, i) => msg(`m${i + 1}`, i % 2 === 0 ? "user" : "assistant", 120));
    const { toCompact, toKeep } = splitForCompaction(msgs, 4);
    assert.equal(toCompact.length, 6);
    assert.equal(toKeep.length, 4);
    assert.equal(toKeep[0].id, "m7");

    const prompt = buildCompactionPrompt("Created batch b-111.", toCompact);
    assert.match(prompt, /b-111/);
    assert.match(prompt, /preserve/i);
  });
});
