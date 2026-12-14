import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approveRound1WithNextRound } from "../src/lib/rounds/approve-with-next";
import { canAddNextRound, type RoundSummary } from "../src/lib/rounds/model";

const r = (roundNumber: number, status: RoundSummary["status"], decision: RoundSummary["decision"], kind: RoundSummary["kind"] = "manual"): RoundSummary =>
  ({ roundNumber, kind, status, decision, score: null });

describe("Approve & create Round 2", () => {
  it("approves when only Round 1 exists and it is undecided", () => {
    assert.equal(approveRound1WithNextRound(true, [r(1, "completed", "none", "ai")]), true);
  });

  it("reproduces the bug: a cancelled Round 2 used to block approval", () => {
    const t = [r(1, "completed", "none", "ai"), r(2, "cancelled", "none")];
    const before = canAddNextRound(t);
    assert.equal(before.ok, false);
    assert.equal(!before.ok && before.reason, "Approve round 1 before adding round 2.");
    assert.equal(approveRound1WithNextRound(true, t), true);
    const after = canAddNextRound(t.map((x) => (x.roundNumber === 1 ? { ...x, decision: "approved" as const } : x)));
    assert.equal(after.ok && after.roundNumber, 2);
  });

  it("also covers a no-show Round 2", () => {
    assert.equal(approveRound1WithNextRound(true, [r(1, "completed", "none", "ai"), r(2, "no_show", "none")]), true);
  });

  it("does nothing without the flag, or when Round 1 is already decided", () => {
    assert.equal(approveRound1WithNextRound(undefined, [r(1, "completed", "none", "ai")]), false);
    assert.equal(approveRound1WithNextRound(true, [r(1, "completed", "approved", "ai")]), false);
    assert.equal(approveRound1WithNextRound(true, [r(1, "completed", "rejected", "ai")]), false);
  });

  it("still blocks when a live Round 2 exists, or later rounds exist", () => {
    assert.equal(approveRound1WithNextRound(true, [r(1, "completed", "none", "ai"), r(2, "scheduled", "none")]), false);
    assert.equal(approveRound1WithNextRound(true, [r(1, "completed", "none", "ai"), r(2, "cancelled", "approved"), r(3, "cancelled", "none")]), false);
  });
});
