import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TRPCError } from "@trpc/server";

process.env.AUTH_SECRET ||= "x".repeat(40);

import { AI_AUTH_FAILED, AI_QUOTA_EXHAUSTED, keyChainExhaustedError } from "@/lib/ai/key-chain";
import { applyKeyOrderPatch, duplicateProviderKeyError } from "@/lib/ai/credentials";
import { classifyPlanChatError, humanWait, planChatErrorToTrpc } from "@/server/round-two/plan-chat-errors";

function quotaErr(retryAfterMs?: number) {
  const last = Object.assign(new Error('Google Gemini rate/quota limit (429) for "gemini-3.6-flash".'), { status: 429, retryAfterMs });
  return keyChainExhaustedError("gemini/org#1, gemini/org#2", last, true, true);
}

describe("planChat error mapping", () => {
  it("quota → TOO_MANY_REQUESTS with Google's retry hint in plain words", () => {
    const err = quotaErr(1_911_000);
    assert.equal(err.code, AI_QUOTA_EXHAUSTED);
    assert.equal((err as { retryAfterMs?: number }).retryAfterMs, 1_911_000);
    const t = planChatErrorToTrpc(err);
    assert.equal(t.code, "TOO_MANY_REQUESTS");
    assert.match(t.message, /quota/i);
    assert.match(t.message, /about 32 minutes/);
    assert.match(t.message, /Settings → AI/);
  });

  it("quota hint can come from the message text", () => {
    const f = classifyPlanChatError(Object.assign(new Error("429 You exceeded your current quota. Please retry in 23.4s."), { status: 429 }));
    assert.equal(f.code, "TOO_MANY_REQUESTS");
    assert.equal(f.retryAfterMs, 23_400);
    assert.match(f.message, /about 23 seconds/);
  });

  it("auth → PRECONDITION_FAILED", () => {
    const last = Object.assign(new Error("API key not valid. Please pass a valid API key."), { status: 400 });
    const err = keyChainExhaustedError("gemini/org#1", last, false, true);
    assert.equal(err.code, AI_AUTH_FAILED);
    const t = planChatErrorToTrpc(err);
    assert.equal(t.code, "PRECONDITION_FAILED");
    assert.match(t.message, /rejected the saved key/);
    assert.equal(planChatErrorToTrpc(Object.assign(new Error("Unauthorized"), { status: 401 })).code, "PRECONDITION_FAILED");
  });

  it("other errors stay 500 with their message; TRPCErrors pass through", () => {
    const t = planChatErrorToTrpc(new Error("The AI did not return any questions. Try rephrasing."));
    assert.equal(t.code, "INTERNAL_SERVER_ERROR");
    assert.match(t.message, /did not return any questions/);
    const own = new TRPCError({ code: "FORBIDDEN", message: "no" });
    assert.equal(planChatErrorToTrpc(own), own);
  });

  it("humanWait", () => {
    assert.equal(humanWait(1_000), "about 1 second");
    assert.equal(humanWait(1_911_000), "about 32 minutes");
    assert.equal(humanWait(3 * 3_600_000), "about 3 hours");
  });
});

describe("duplicate AI keys on save", () => {
  it("flags the same key saved twice, never echoing it", () => {
    const next = applyKeyOrderPatch({}, "gemini", [{ value: "AIzaSAME-KEY-123" }, { value: "AIzaOTHER-456" }, { value: "AIzaSAME-KEY-123" }]);
    const msg = duplicateProviderKeyError(next, "gemini");
    assert.ok(msg);
    assert.match(msg!, /Key #3 is the same as key #1/);
    assert.doesNotMatch(msg!, /AIza/);
  });

  it("distinct keys pass", () => {
    const next = applyKeyOrderPatch({}, "gemini", [{ value: "AIzaA" }, { value: "AIzaB" }]);
    assert.equal(duplicateProviderKeyError(next, "gemini"), null);
    assert.equal(duplicateProviderKeyError({}, "openai"), null);
  });
});
