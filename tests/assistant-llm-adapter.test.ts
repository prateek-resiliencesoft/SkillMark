import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildProviderOrder,
  parseJsonToolEnvelope,
  runToolCapableTurn,
  type AdapterToolDef,
} from "@/lib/assistant/llm-adapter";
import type { ProviderCandidate } from "@/lib/assistant/types";

const TOOLS: AdapterToolDef[] = [
  {
    name: "list_batches",
    description: "List batches in the active org",
    parameters: { type: "object", properties: { limit: { type: "number" } }, additionalProperties: false },
  },
];

describe("assistant llm-adapter (BYOK failover + live model switch)", () => {
  it("prioritizes pinned provider+model first while keeping remaining BYOK keys as failover", () => {
    const chain: ProviderCandidate[] = [
      { provider: "openai", apiKey: "k-oa", model: "gpt-4o", keyTier: "paid", keyIndex: 0 },
      { provider: "groq", apiKey: "k-gq", model: "openai/gpt-oss-20b", keyTier: "free", keyIndex: 0 },
      { provider: "gemini", apiKey: "k-gm", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
    ];
    const ordered = buildProviderOrder(chain, "groq", "llama-3.3-70b-versatile");
    assert.equal(ordered[0].provider, "groq");
    assert.equal(ordered[0].model, "llama-3.3-70b-versatile");
    assert.equal(ordered.length, 3);
  });

  it("fails over on 429 quota from primary key to secondary provider cleanly", async () => {
    const chain: ProviderCandidate[] = [
      { provider: "groq", apiKey: "k-gq", model: "llama-3.3-70b-versatile", keyTier: "free", keyIndex: 0 },
      { provider: "gemini", apiKey: "k-gm", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
    ];
    const calls: string[] = [];
    const res = await runToolCapableTurn(
      chain,
      {
        system: "Help user.",
        messages: [{ role: "user", content: "List my batches" }],
        tools: TOOLS,
      },
      {
        invokeProvider: async (c) => {
          calls.push(`${c.provider}:${c.model}`);
          if (c.provider === "groq") {
            const err = new Error("Rate limit exceeded 429") as Error & { status?: number };
            err.status = 429;
            throw err;
          }
          return {
            text: "",
            toolCalls: [{ id: "tc1", name: "list_batches", args: { limit: 10 } }],
            usage: { promptTokens: 50, completionTokens: 20, totalTokens: 70 },
          };
        },
      },
    );
    assert.deepEqual(calls, ["groq:llama-3.3-70b-versatile", "gemini:gemini-3.6-flash"]);
    assert.equal(res.providerUsed, "gemini");
    assert.equal(res.toolCalls[0].name, "list_batches");
    assert.deepEqual(res.toolCalls[0].args, { limit: 10 });
  });

  it("parses JSON tool-call fallback envelopes for custom endpoints without native tools", () => {
    const raw = `Sure, let me check batches.\n\`\`\`json\n{"tool_calls":[{"name":"list_batches","arguments":{"limit":5}}]}\n\`\`\``;
    const parsed = parseJsonToolEnvelope(raw);
    assert.ok(parsed);
    assert.equal(parsed.toolCalls[0].name, "list_batches");
    assert.deepEqual(parsed.toolCalls[0].args, { limit: 5 });

    assert.equal(parseJsonToolEnvelope("Normal markdown response without tools."), null);
  });

  it("fails over when primary provider returns an empty response and degrades cleanly if all return empty", async () => {
    const chain: ProviderCandidate[] = [
      { provider: "gemini", apiKey: "k-gm", model: "gemini-3.6-flash", keyTier: "free", keyIndex: 0 },
      { provider: "groq", apiKey: "k-gq", model: "llama-3.3-70b-versatile", keyTier: "free", keyIndex: 0 },
    ];
    const tried: string[] = [];
    const recovered = await runToolCapableTurn(
      chain,
      { system: "Help.", messages: [{ role: "user", content: "Hi" }], tools: [] },
      {
        invokeProvider: async (c) => {
          tried.push(c.provider);
          if (c.provider === "gemini") {
            return { text: "   ", toolCalls: [], usage: { promptTokens: 20, completionTokens: 0, totalTokens: 20 } };
          }
          return { text: "Hello! How can I help?", toolCalls: [], usage: { promptTokens: 20, completionTokens: 6, totalTokens: 26 } };
        },
      },
    );
    assert.deepEqual(tried, ["gemini", "groq"]);
    assert.equal(recovered.providerUsed, "groq");
    assert.equal(recovered.failoverUsed, true);
    assert.equal(recovered.text, "Hello! How can I help?");

    const allEmpty = await runToolCapableTurn(
      [chain[0]],
      { system: "Help.", messages: [{ role: "user", content: "Hi" }], tools: [] },
      {
        invokeProvider: async () => ({ text: "", toolCalls: [], usage: { promptTokens: 20, completionTokens: 0, totalTokens: 20 } }),
      },
    );
    assert.equal(allEmpty.text, "");
    assert.equal(allEmpty.toolCalls.length, 0);
  });

  it("fails over when primary provider throws Request timed out and surfaces 504 when all time out", async () => {
    const chain: ProviderCandidate[] = [
      { provider: "openai", apiKey: "k-oa", model: "gpt-4o", keyTier: "paid", keyIndex: 0 },
      { provider: "groq", apiKey: "k-gq", model: "llama-3.3-70b-versatile", keyTier: "free", keyIndex: 0 },
    ];
    const tried: string[] = [];
    const recovered = await runToolCapableTurn(
      chain,
      { system: "Help.", messages: [{ role: "user", content: "Hi" }], tools: [] },
      {
        invokeProvider: async (c) => {
          tried.push(c.provider);
          if (c.provider === "openai") {
            const err = new Error("Request timed out.");
            err.name = "APIConnectionTimeoutError";
            throw err;
          }
          return { text: "Recovered after timeout.", toolCalls: [], usage: { promptTokens: 20, completionTokens: 4, totalTokens: 24 } };
        },
      },
    );
    assert.deepEqual(tried, ["openai", "groq"]);
    assert.equal(recovered.providerUsed, "groq");
    assert.equal(recovered.failoverUsed, true);
    assert.equal(recovered.text, "Recovered after timeout.");

    await assert.rejects(
      () =>
        runToolCapableTurn(
          chain,
          { system: "Help.", messages: [{ role: "user", content: "Hi" }], tools: [] },
          {
            invokeProvider: async () => {
              throw new Error("Request timed out.");
            },
          },
        ),
      (err: Error & { status?: number; code?: string }) =>
        err.status === 504 && err.code === "TIMEOUT" && /timed out/i.test(err.message),
    );
  });
});
