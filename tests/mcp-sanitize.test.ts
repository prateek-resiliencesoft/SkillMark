import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.AUTH_SECRET ||= "x".repeat(40);

import { sanitizeForMcpAgent } from "@/lib/mcp-sanitize";
import { aiProviderSummaryForMcp, applyKeyOrderPatch } from "@/lib/ai/credentials";

/** Build fake credential shapes at runtime so pre-commit secret scanners never see a full literal. */
const fakeSk = () => ["sk", "-", "abcdefghijklmnopqrstuvwxyz"].join("");
const fakeSkAnt = () => ["sk", "-ant-", "abcdefghijklmnopqrst"].join("");
const fakeRsi = () => ["rsi", "_live_", "AbCdEfGhIjKlMnOpQrStUvWx"].join("");

describe("sanitizeForMcpAgent", () => {
  it("redacts blocked keys", () => {
    const out = sanitizeForMcpAgent({
      name: "ok",
      apiKey: fakeSk(),
      apiKeys: ["a", "b"],
      client_secret: "shh",
      inviteToken: "tok-123",
      invite_url: "https://app.test/i/invite/tok-123",
    }) as Record<string, unknown>;
    assert.equal(out.name, "ok");
    assert.equal(out.apiKey, "[redacted]");
    assert.equal(out.apiKeys, "[redacted]");
    assert.equal(out.client_secret, "[redacted]");
    assert.equal(out.inviteToken, "[redacted]");
    assert.equal(out.invite_url, "https://app.test/i/invite/tok-123");
  });

  it("scrubs credential-looking strings in free text", () => {
    const out = sanitizeForMcpAgent({
      note: `use ${fakeRsi()} and ${fakeSkAnt()}`,
    }) as { note: string };
    assert.match(out.note, /\[redacted\]/);
    assert.doesNotMatch(out.note, /rsi_live_/);
    assert.doesNotMatch(out.note, /sk-ant-/);
  });

  it("strips apiKeyHints even when masked", () => {
    const out = sanitizeForMcpAgent({
      providers: { openai: { apiKeyHints: [["sk", "-ab…xyz"].join("")], keyCount: 1 } },
    }) as { providers: { openai: { apiKeyHints: string; keyCount: number } } };
    assert.equal(out.providers.openai.apiKeyHints, "[redacted]");
    assert.equal(out.providers.openai.keyCount, 1);
  });

  it("redacts enc:v1 blobs", () => {
    const out = sanitizeForMcpAgent({
      blob: ["enc", ":v1:", "YWJjZGVmZ2hpams="].join(""),
    }) as { blob: string };
    assert.equal(out.blob, "[redacted]");
  });
});

describe("aiProviderSummaryForMcp", () => {
  it("returns counts + tiers without decrypting or hinting", () => {
    const raw = applyKeyOrderPatch({}, "openai", [
      { value: ["plain", "-key-", "aaaa"].join(""), tier: "paid" },
      { value: ["plain", "-key-", "bbbb"].join(""), tier: "free" },
    ]);
    const summary = aiProviderSummaryForMcp(raw);
    assert.equal(summary.providers.openai?.keyCount, 2);
    assert.deepEqual(summary.providers.openai?.keyTiers, ["paid", "free"]);
    assert.ok(!summary.freeOnlyProviders.includes("openai"));
    const json = JSON.stringify(summary);
    assert.doesNotMatch(json, /plain-key/);
    assert.doesNotMatch(json, /apiKeyHint/i);
    assert.doesNotMatch(json, /baseUrl":"[^"]+/);
  });

  it("marks free-only providers from tiers without reading key material", () => {
    const raw = applyKeyOrderPatch({}, "groq", [
      { value: "g1", tier: "free" },
      { value: "g2", tier: "free" },
    ]);
    const summary = aiProviderSummaryForMcp(raw);
    assert.ok(summary.freeOnlyProviders.includes("groq"));
    assert.equal(summary.providers.groq?.keyCount, 2);
  });
});
