import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.AUTH_SECRET ||= "x".repeat(40);

import {
  applyKeyOrderPatch,
  freeOnlyProvidersFromRaw,
  maskAiProviders,
  mergeAiProvidersPatch,
  normalizeKeyTiers,
} from "@/lib/ai/credentials";

describe("normalizeKeyTiers", () => {
  it("pads missing tiers to free", () => {
    assert.deepEqual(normalizeKeyTiers(undefined, 3), ["free", "free", "free"]);
    assert.deepEqual(normalizeKeyTiers(["paid"], 3), ["paid", "free", "free"]);
  });

  it("rejects invalid entries as free", () => {
    assert.deepEqual(normalizeKeyTiers(["paid", "gold", null], 3), ["paid", "free", "free"]);
  });

  it("trims to keyCount", () => {
    assert.deepEqual(normalizeKeyTiers(["free", "paid", "paid"], 1), ["free"]);
  });

  it("returns empty when keyCount is 0", () => {
    assert.deepEqual(normalizeKeyTiers(["paid"], 0), []);
  });
});

describe("keyTiers persistence", () => {
  it("clears keyTiers when apiKeys cleared", () => {
    const seeded = applyKeyOrderPatch({}, "gemini", [{ value: "g", tier: "paid" }]);
    const cleared = mergeAiProvidersPatch(seeded, { gemini: { apiKeys: [] } });
    const row = (cleared as { gemini?: { keyTiers?: unknown; apiKeys?: unknown[] } }).gemini;
    assert.deepEqual(row?.apiKeys ?? [], []);
    assert.deepEqual(normalizeKeyTiers(row?.keyTiers, row?.apiKeys?.length ?? 0), []);
  });

  it("maskAiProviders returns keyTiers aligned with hints", () => {
    const raw = applyKeyOrderPatch({}, "openai", [
      { value: "secret-a", tier: "paid" },
      { value: "secret-b", tier: "free" },
    ]);
    const masked = maskAiProviders(raw);
    assert.equal(masked.openai.keyCount, 2);
    assert.deepEqual(masked.openai.keyTiers, ["paid", "free"]);
    assert.equal(masked.openai.apiKeyHints.length, 2);
  });

  it("freeOnlyProvidersFromRaw follows Free/Paid badges across providers", () => {
    let raw = applyKeyOrderPatch({}, "groq", [
      { value: "g1", tier: "free" },
      { value: "g2", tier: "free" },
    ]);
    raw = applyKeyOrderPatch(raw, "gemini", [{ value: "ge1", tier: "free" }]);
    raw = applyKeyOrderPatch(raw, "openai", [
      { value: "o1", tier: "paid" },
      { value: "o2", tier: "free" },
    ]);
    const freeOnly = freeOnlyProvidersFromRaw(raw);
    assert.ok(freeOnly.has("groq"));
    assert.ok(freeOnly.has("gemini"));
    assert.equal(freeOnly.has("openai"), false); // mixed → not free-only
  });
});
