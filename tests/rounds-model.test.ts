import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAddNextRound,
  combinedScore,
  decisionLockReason,
  deriveAiStatus,
  hasLaterRound,
  round1Decision,
  roundLabel,
  roundsSignature,
  type RoundSummary,
} from "@/lib/rounds/model";

const r = (roundNumber: number, over: Partial<RoundSummary> = {}): RoundSummary => ({
  roundNumber,
  kind: "ai",
  status: "completed",
  decision: "approved",
  score: null,
  ...over,
});

describe("round 1 decision mapping", () => {
  it("maps candidate decisionStatus", () => {
    assert.equal(round1Decision("approved"), "approved");
    assert.equal(round1Decision("rejected"), "rejected");
    assert.equal(round1Decision("none"), "none");
    assert.equal(round1Decision("followup_sent"), "none");
    assert.equal(round1Decision(null), "none");
  });
});

describe("canAddNextRound", () => {
  it("allows round 2 after an approved round 1", () => {
    assert.deepEqual(canAddNextRound([r(1)]), { ok: true, roundNumber: 2 });
  });

  it("numbers the next round after the latest, however many exist", () => {
    assert.deepEqual(canAddNextRound([r(1), r(2, { kind: "manual", status: "ended" }), r(3)]), { ok: true, roundNumber: 4 });
  });

  it("blocks when the latest round is not approved", () => {
    const out = canAddNextRound([r(1), r(2, { decision: "none" })]);
    assert.equal(out.ok, false);
    assert.match((out as { reason: string }).reason, /Approve round 2/);
  });

  it("blocks a held round until it is approved", () => {
    const out = canAddNextRound([r(1), r(2, { decision: "hold" })]);
    assert.equal(out.ok, false);
    assert.match((out as { reason: string }).reason, /on hold/);
  });

  it("a rejection ends the chain", () => {
    const out = canAddNextRound([r(1), r(2, { decision: "rejected" })]);
    assert.equal(out.ok, false);
    assert.match((out as { reason: string }).reason, /rejected/);
  });

  it("blocks while the latest round is still active", () => {
    for (const status of ["invited", "scheduled", "in_progress"] as const) {
      const out = canAddNextRound([r(1), r(2, { status, decision: "approved" })]);
      assert.equal(out.ok, false, status);
      assert.match((out as { reason: string }).reason, /still active/, status);
    }
  });

  it("checks the round's state before its decision (a draft says draft, not approve)", () => {
    const draft = canAddNextRound([r(1), r(2, { kind: "manual", status: "draft", decision: "none" })]);
    assert.equal(draft.ok, false);
    assert.match((draft as { reason: string }).reason, /still a draft/);
    const live = canAddNextRound([r(1), r(2, { kind: "manual", status: "in_progress", decision: "none" })]);
    assert.match((live as { reason: string }).reason, /still active/);
    const expired = canAddNextRound([r(1), r(2, { status: "expired", decision: "none" })]);
    assert.match((expired as { reason: string }).reason, /expired/);
  });

  it("replaces a cancelled or no-show manual round in place", () => {
    for (const status of ["cancelled", "no_show"] as const) {
      assert.deepEqual(canAddNextRound([r(1), r(2), r(3, { kind: "manual", status, decision: "none" })]), { ok: true, roundNumber: 3, replaces: true });
    }
    const reopened = canAddNextRound([r(1, { decision: "none" }), r(2, { kind: "manual", status: "cancelled", decision: "none" })]);
    assert.equal(reopened.ok, false, "replacing still needs the previous round approved");
    const ai = canAddNextRound([r(1), r(2, { kind: "ai", status: "cancelled", decision: "none" })]);
    assert.equal(ai.ok, false);
    assert.match((ai as { reason: string }).reason, /Remove it/);
  });

  it("locks a round's decision once a later round exists", () => {
    const chain = [r(1), r(2), r(3, { decision: "none" })];
    assert.equal(hasLaterRound(chain, 2), true);
    assert.equal(hasLaterRound(chain, 3), false);
    assert.match(decisionLockReason(chain, 1) ?? "", /Round 2 already exists/);
    assert.equal(decisionLockReason(chain, 3), null);
    assert.equal(hasLaterRound([r(1), r(2, { status: "cancelled" })], 1), false, "a removed round does not lock");
  });

  it("does not block on round 1's session state", () => {
    assert.deepEqual(canAddNextRound([r(1, { status: "invited" })]), { ok: true, roundNumber: 2 });
  });

  it("works from unsorted input", () => {
    assert.deepEqual(canAddNextRound([r(3), r(1), r(2)]), { ok: true, roundNumber: 4 });
  });

  it("refuses an empty chain", () => {
    assert.equal(canAddNextRound([]).ok, false);
  });
});

describe("deriveAiStatus", () => {
  const base = { cancelledAt: null, aiCandidateId: null, expiresAt: null, sessionStatus: null };
  const now = new Date("2026-12-04T10:00:00Z");

  it("draft until an invite exists", () => {
    assert.equal(deriveAiStatus({ ...base, now }), "draft");
  });
  it("cancelled wins", () => {
    assert.equal(deriveAiStatus({ ...base, cancelledAt: "2026-12-01T00:00:00Z", aiCandidateId: "c", now }), "cancelled");
  });
  it("invited while the link is open and unused", () => {
    assert.equal(deriveAiStatus({ ...base, aiCandidateId: "c", expiresAt: "2026-12-10T00:00:00Z", now }), "invited");
    assert.equal(deriveAiStatus({ ...base, aiCandidateId: "c", expiresAt: null, now }), "invited");
  });
  it("expired when the link lapsed before any session", () => {
    assert.equal(deriveAiStatus({ ...base, aiCandidateId: "c", expiresAt: "2026-12-01T00:00:00Z", now }), "expired");
  });
  it("follows the session once started", () => {
    const s = { ...base, aiCandidateId: "c", expiresAt: "2026-12-01T00:00:00Z", now };
    assert.equal(deriveAiStatus({ ...s, sessionStatus: "IN_PROGRESS" }), "in_progress");
    assert.equal(deriveAiStatus({ ...s, sessionStatus: "COMPLETED" }), "completed");
    assert.equal(deriveAiStatus({ ...s, sessionStatus: "ABANDONED" }), "cancelled");
  });
});

describe("roundsSignature", () => {
  it("is stable, order-independent and changes with status, decision or score", () => {
    const a = roundsSignature([r(2, { score: 7 }), r(1)]);
    assert.equal(a, roundsSignature([r(1), r(2, { score: 7 })]));
    assert.notEqual(a, roundsSignature([r(1), r(2, { score: 8 })]));
    assert.notEqual(a, roundsSignature([r(1), r(2, { score: 7, decision: "hold" })]));
    assert.notEqual(a, roundsSignature([r(1), r(2, { score: 7, status: "ended" })]));
  });
});

describe("labels and combined score", () => {
  it("labels with the real number and kind", () => {
    assert.equal(roundLabel(3, "ai"), "Round 3 · AI");
    assert.equal(roundLabel(2, "manual"), "Round 2 · Manual");
  });
  it("averages scored rounds only, 1 decimal", () => {
    assert.equal(combinedScore([{ score: 8 }, { score: 7 }, { score: null }]), 7.5);
    assert.equal(combinedScore([{ score: 7.26 }, { score: 7.1 }]), 7.2);
    assert.equal(combinedScore([{ score: null }]), null);
    assert.equal(combinedScore([]), null);
  });
});
