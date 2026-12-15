import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { finalApprovalEligibility } from "../src/lib/rounds/final-approval";
import type { RoundSummary } from "../src/lib/rounds/model";

const r = (roundNumber: number, status: RoundSummary["status"], decision: RoundSummary["decision"]): RoundSummary =>
  ({ roundNumber, kind: roundNumber === 1 ? "ai" : "manual", status, decision, score: null });

describe("finalApprovalEligibility", () => {
  const base = [r(1, "completed", "approved"), r(2, "ended", "approved")];

  it("final round (2+) approved and finished → allowed", () => {
    assert.deepEqual(finalApprovalEligibility(base, 2), { ok: true });
    assert.deepEqual(finalApprovalEligibility([...base.slice(0, 2), r(3, "completed", "approved")], 3), { ok: true });
  });

  it("not approved → blocked", () => {
    assert.deepEqual(finalApprovalEligibility([r(1, "completed", "approved"), r(2, "ended", "none")], 2), { ok: false, reason: "not_approved" });
    assert.deepEqual(finalApprovalEligibility([r(1, "completed", "approved"), r(2, "ended", "rejected")], 2), { ok: false, reason: "not_approved" });
    assert.deepEqual(finalApprovalEligibility([r(1, "completed", "approved"), r(2, "ended", "hold")], 2), { ok: false, reason: "not_approved" });
  });

  it("round not finished → blocked", () => {
    assert.deepEqual(finalApprovalEligibility([r(1, "completed", "approved"), r(2, "scheduled", "approved")], 2), { ok: false, reason: "not_finished" });
  });

  it("a later round exists → this is not the final round", () => {
    assert.deepEqual(finalApprovalEligibility([...base, r(3, "scheduled", "none")], 2), { ok: false, reason: "later_round" });
  });

  it("a cancelled later round does not count", () => {
    assert.deepEqual(finalApprovalEligibility([...base, r(3, "cancelled", "none")], 2), { ok: true });
  });

  it("Round 1 is not sent from here, and unknown rounds are refused", () => {
    assert.deepEqual(finalApprovalEligibility([r(1, "completed", "approved")], 1), { ok: false, reason: "not_next_round" });
    assert.deepEqual(finalApprovalEligibility(base, 5), { ok: false, reason: "not_next_round" });
  });

  it("already sent → blocked (no double send)", () => {
    assert.deepEqual(finalApprovalEligibility(base, 2, "2026-12-15T07:00:00Z"), { ok: false, reason: "already_sent" });
  });
});

describe("final approval wiring (source checks)", () => {
  const rounds = fs.readFileSync(new URL("../src/server/routers/rounds.ts", import.meta.url), "utf8");
  it("sendFinalApproval checks permission and eligibility; decide never sends it", () => {
    const proc = rounds.slice(rounds.indexOf("sendFinalApproval:"), rounds.indexOf("/** Add the same AI round"));
    assert.match(proc, /requireProjectManager/);
    assert.match(proc, /finalApprovalEligibility\(/);
    assert.match(proc, /sendFinalApprovalWhatsapp/);
    const decide = rounds.slice(rounds.indexOf("async function decideRound"), rounds.indexOf("export const roundsRouter"));
    assert.doesNotMatch(decide, /FinalApproval|Whatsapp/);
  });
});
