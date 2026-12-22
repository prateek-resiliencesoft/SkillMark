import assert from "node:assert/strict";
import { test } from "node:test";
import { FailoverProvider } from "@/lib/ai/registry";
import type { LLMProvider } from "@/lib/ai/types";

function fake(id: string, run: LLMProvider["generateResponse"]): LLMProvider {
  return { id, name: id, models: [id], defaultModel: id, generateResponse: run, async *streamResponse() {} };
}

test("a hanging provider gives way to the backup within the overall deadline", async () => {
  const hang = fake("openai", (p) =>
    new Promise((_, reject) => p.signal!.addEventListener("abort", () => reject(new Error("Request was aborted.")))),
  );
  const ok = fake("gemini", async () => ({ content: "{}", finishReason: "stop", model: "gemini" }));
  const chain = [hang, ok].map((provider) => ({ provider, model: provider.id, source: "env" as const, keyIndex: 0 }));
  const keepAlive = setTimeout(() => {}, 5_000);
  const res = await new FailoverProvider(chain).generateResponse({
    messages: [],
    signal: AbortSignal.timeout(4_000),
    attemptTimeoutMs: 50,
  });
  clearTimeout(keepAlive);
  assert.equal(res.model, "gemini");
});
