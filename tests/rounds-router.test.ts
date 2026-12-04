import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (p: string) => readFileSync(p, "utf8");

describe("next rounds wiring (source shape)", () => {
  it("registers the rounds router", () => {
    assert.match(read("src/server/routers/_app.ts"), /rounds:\s*roundsRouter/);
  });

  it("createDraft gates on the previous round and links candidate_rounds", () => {
    const src = read("src/server/routers/roundTwo.ts");
    assert.match(src, /canAddNextRound/);
    assert.match(src, /from\("candidate_rounds"\)/);
    assert.match(src, /return \{ id: [^}]*roundNumber/);
  });

  it("hides hidden round interviews from the interview list and options", () => {
    const src = read("src/server/routers/interview.ts");
    assert.ok((src.match(/\.is\("roundOwnerCandidateId", null\)/g) ?? []).length >= 2);
  });

  it("decisions and queue are exposed on the rounds router", () => {
    const src = read("src/server/routers/rounds.ts");
    for (const name of ["timeline", "createAi", "saveAiPlan", "sendAiInvite", "cancelAi", "queue", "list", "decide", "generateSummary"]) {
      assert.match(src, new RegExp(`\\b${name}:`), name);
    }
  });

  it("round pages use the next-rounds components", () => {
    const page = read("src/app/(dashboard)/round-two/page.tsx");
    assert.match(page, /trpc\.rounds\.queue/);
    assert.match(page, /AddNextRoundDialog/);
    assert.match(page, /NextRoundsPanel/);
  });
});
