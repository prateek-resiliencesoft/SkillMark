import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AvailableModelOption } from "../src/lib/assistant/types";
import { pickDefaultFreeModel } from "../src/lib/assistant/byok";
import { isChatModel } from "../src/lib/assistant/model-catalog";

describe("assistant model catalog filter", () => {
  it("keeps chat models and drops embeddings, speech and image models", () => {
    assert.equal(isChatModel("gemini", "gemini-3.6-flash"), true);
    assert.equal(isChatModel("gemini", "gemini-embedding-001"), false);
    assert.equal(isChatModel("gemini", "gemini-2.5-flash-preview-tts"), false);
    assert.equal(isChatModel("gemini", "imagen-4.0-generate"), false);
    assert.equal(isChatModel("openai", "gpt-4o-mini"), true);
    assert.equal(isChatModel("openai", "text-embedding-3-small"), false);
    assert.equal(isChatModel("openai", "whisper-1"), false);
    assert.equal(isChatModel("groq", "llama-3.3-70b-versatile"), true);
    assert.equal(isChatModel("groq", "whisper-large-v3"), false);
    assert.equal(isChatModel("anthropic", "claude-sonnet-4-20250514"), true);
  });
});

describe("default model", () => {
  it("picks the first free-tier model and nothing when only paid keys exist", () => {
    const models: AvailableModelOption[] = [
      { provider: "openai", model: "gpt-4o", label: "OpenAI · gpt-4o", keyTier: "paid", configuredKeys: 1 },
      { provider: "gemini", model: "gemini-3.6-flash", label: "Gemini · gemini-3.6-flash", keyTier: "free", configuredKeys: 1 },
    ];
    assert.equal(pickDefaultFreeModel(models)?.model, "gemini-3.6-flash");
    assert.equal(pickDefaultFreeModel([models[0]!]), null);
  });
});
