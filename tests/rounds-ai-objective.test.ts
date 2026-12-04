import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DYNAMIC_SEED_QUESTION, composeAiObjective, planToQuestionRows } from "@/lib/rounds/ai-objective";

describe("composeAiObjective", () => {
  it("fixed mode keeps the listed questions and adds earlier rounds", () => {
    const out = composeAiObjective({ baseObjective: "Hire a backend dev", roundObjective: "Go deep on SQL", aiMode: "fixed", earlierRounds: "Round 2 (manual panel)\n  Summary: ok" });
    assert.match(out, /^Hire a backend dev/);
    assert.match(out, /This round's objective: Go deep on SQL/);
    assert.match(out, /Ask the listed questions/);
    assert.match(out, /Earlier rounds \(do not repeat[^)]*\):\nRound 2/);
  });

  it("dynamic mode tells the AI to choose its own questions", () => {
    const out = composeAiObjective({ baseObjective: null, roundObjective: "Culture fit", aiMode: "dynamic", earlierRounds: "" });
    assert.match(out, /Decide the topics and follow-up questions yourself/);
    assert.doesNotMatch(out, /Earlier rounds/);
    assert.doesNotMatch(out, /^\n/);
  });
});

describe("planToQuestionRows", () => {
  const plan = [
    { id: "a", text: "Explain indexes", category: "technical" as const, rationale: "Weak in R1", followUps: ["Composite?"] },
    { id: "b", text: "Tell me about a conflict", category: "behavioral" as const },
  ];

  it("fixed: one ordered OPEN_ENDED row per item", () => {
    const rows = planToQuestionRows("fixed", plan);
    assert.deepEqual(rows.map((r) => [r.order, r.text, r.type]), [[0, "Explain indexes", "OPEN_ENDED"], [1, "Tell me about a conflict", "OPEN_ENDED"]]);
    assert.equal(rows[0].description, "Weak in R1");
    assert.deepEqual(rows[0].followUpPrompts, ["Composite?"]);
    assert.equal(rows[1].followUpPrompts, null);
  });

  it("dynamic: a single seed question regardless of the plan", () => {
    const rows = planToQuestionRows("dynamic", plan);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].text, DYNAMIC_SEED_QUESTION);
  });
});
