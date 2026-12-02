import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signBridgePayload, verifyBridgeSignature } from "@/lib/assistant/bridge-auth";
import { buildCandidatesFromResolved, toAvailableModels } from "@/lib/assistant/byok";
import type { ResolvedAiCredentials, AiProvidersStored } from "@/lib/ai/credentials";

describe("assistant bridge auth & multi-provider BYOK resolver", () => {
  it("validates HMAC bridge payload signatures and rejects tampering or stale timestamps", () => {
    process.env.ASSISTANT_INTERNAL_SECRET = "test-assistant-secret-32-chars-minimum-1234";
    const body = JSON.stringify({ toolName: "list_batches", args: {} });
    const ts = String(Date.now());
    const sig = signBridgePayload(body, ts);

    assert.equal(verifyBridgeSignature(body, ts, sig), true);
    assert.equal(verifyBridgeSignature(body + "x", ts, sig), false);
    assert.equal(verifyBridgeSignature(body, String(Date.now() - 10 * 60_000), sig), false);
  });

  it("resolves all 6 ResilienceSoft Interview AI BYOK providers for live switching without exposing raw keys in model list", () => {
    const creds: ResolvedAiCredentials = {
      openai: { apiKeys: ["sk-oa-secret"], from: "org" },
      gemini: { apiKeys: ["AIza-gm-secret"], baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", from: "org" },
      nvidia: { apiKeys: ["nvapi-secret"], baseUrl: "https://integrate.api.nvidia.com/v1", from: "org" },
      anthropic: { apiKeys: ["sk-ant-secret"], from: "org" },
      groq: { apiKeys: ["gsk_secret1", "gsk_secret2"], baseUrl: "https://api.groq.com/openai/v1", from: "org" },
      custom: { apiKeys: ["custom-k"], baseUrl: "https://llm.internal.example/v1", from: "org" },
    };
    const stored: AiProvidersStored = {
      routing: { generate: ["groq", "gemini", "openai"] },
      groq: { apiKeys: ["gsk_secret1", "gsk_secret2"], keyTiers: ["free", "free"], textModel: "llama-3.3-70b-versatile" },
      openai: { apiKeys: ["sk-oa-secret"], keyTiers: ["paid"], textModel: "gpt-4o" },
      gemini: { apiKeys: ["AIza-gm-secret"], keyTiers: ["free"], textModel: "gemini-3.6-flash" },
    };

    const candidates = buildCandidatesFromResolved(creds, stored);
    assert.equal(candidates[0].provider, "groq");
    assert.equal(candidates[0].model, "llama-3.3-70b-versatile");
    const uniqueProviders = new Set(candidates.map((c) => c.provider));
    assert.equal(uniqueProviders.size, 6);

    const safeModels = toAvailableModels(candidates);
    const json = JSON.stringify(safeModels);
    assert.doesNotMatch(json, /sk-oa-secret|AIza-gm-secret|sk-ant-secret|gsk_secret/);
    assert.ok(safeModels.some((m) => m.provider === "groq" && m.configuredKeys === 2));
    assert.ok(safeModels.some((m) => m.provider === "gemini"));
    assert.ok(safeModels.some((m) => m.provider === "openai"));
  });
});
