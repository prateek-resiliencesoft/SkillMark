import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { priorRoundsPrompt } from "@/lib/rounds/prior-context";

describe("priorRoundsPrompt", () => {
  it("is empty without prior rounds", () => {
    assert.equal(priorRoundsPrompt(undefined), "");
    assert.equal(priorRoundsPrompt([]), "");
  });

  it("lists rounds in order with score, summary, strengths and concerns", () => {
    const out = priorRoundsPrompt([
      { roundNumber: 3, kind: "ai", score: null, summary: "Solid on SQL.", strengths: [], concerns: ["Shaky on caching"] },
      { roundNumber: 2, kind: "manual", score: 7.25, summary: "Good panel.", strengths: ["Clear"], concerns: [] },
    ]);
    const lines = out.split("\n");
    assert.equal(lines[0], "Round 2 (manual panel) score: 7.3 / 10");
    assert.ok(out.indexOf("Round 2") < out.indexOf("Round 3"));
    assert.match(out, /Round 3 \(AI\)\n {2}Summary: Solid on SQL\./);
    assert.match(out, /Strengths: Clear/);
    assert.match(out, /Concerns: Shaky on caching/);
  });
});

describe("prior rounds reach every later round's AI", () => {
  it("round1ContextPrompt appends earlier rounds", () => {
    const src = readFileSync("src/server/round-two/context.ts", "utf8");
    assert.match(src, /priorRoundsPrompt\(ctx\.priorRounds\)/);
    assert.match(src, /Earlier rounds:/);
  });

  it("Round1Context carries priorRounds", () => {
    const src = readFileSync("src/lib/round-two/types.ts", "utf8");
    assert.match(src, /priorRounds\?: PriorRoundContext\[\]/);
  });
});
