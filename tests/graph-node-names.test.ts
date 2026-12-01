import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// LangGraph throws at compile() when a node name equals a State key
// ("style is already being used as a state attribute"), which silently
// killed every Round 2 report + post-call transcription.
const GRAPHS = [
  "src/server/round-two/report.ts",
  "src/server/round-two/plan.ts",
  "src/server/round-two/copilot.ts",
  "src/lib/session-summary.ts",
  "src/lib/ai/flows/question-set.ts",
];

describe("LangGraph node names never collide with state keys", () => {
  for (const file of GRAPHS) {
    it(file, () => {
      const src = readFileSync(file, "utf8");
      const keys = new Set([...src.matchAll(/^\s*(\w+): Annotation/gm)].map((m) => m[1]));
      const nodes = [...src.matchAll(/addNode\("(\w+)"/g)].map((m) => m[1]);
      assert.ok(nodes.length > 0, "graph has nodes");
      assert.deepEqual(nodes.filter((n) => keys.has(n)), []);
    });
  }
  it("round 2 report graph compiles (runtime check)", async () => {
    const { Annotation, StateGraph, START, END } = await import("@langchain/langgraph");
    const S = Annotation.Root({ style: Annotation<unknown>() });
    assert.throws(() => new StateGraph(S).addNode("style", () => ({})).addEdge(START, "style").addEdge("style", END).compile());
    const ok = new StateGraph(S).addNode("style_signals", () => ({})).addEdge(START, "style_signals").addEdge("style_signals", END).compile();
    assert.ok(ok);
  });
});
