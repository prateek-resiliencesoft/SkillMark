import assert from "node:assert/strict";
import { test } from "node:test";
import { CompatibleOpenAIProvider } from "@/lib/ai/providers/compatible";

test("a full Gemini model gives way to the next one, and is tried last afterwards", async () => {
  const provider = new CompatibleOpenAIProvider({
    id: "gemini",
    name: "Google Gemini",
    apiKey: "test-key",
    baseURL: "http://127.0.0.1:9/v1",
    models: ["gemini-3.6-flash"],
    defaultModel: "gemini-3.6-flash",
  });
  const tried: string[] = [];
  (provider as unknown as { client: unknown }).client = {
    apiKey: "test-key",
    chat: {
      completions: {
        create: async ({ model }: { model: string }) => {
          tried.push(model);
          if (model === "gemini-3.6-flash") throw Object.assign(new Error("429 quota exceeded"), { status: 429 });
          return { choices: [{ message: { content: "{}" }, finish_reason: "stop" }] };
        },
      },
    },
  };
  const first = await provider.generateResponse({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(first.model, "gemini-3.8-flash");
  await provider.generateResponse({ messages: [{ role: "user", content: "hi" }] });
  assert.deepEqual(tried, ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-flash"]);
});
