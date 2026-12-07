import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSessionRoundTabs,
  defaultSessionRound,
  parseSessionRoundParam,
  resolveSessionRound,
  roundsNeedPolling,
  sessionNextStep,
  withSessionRoundParam,
  type SessionRound,
} from "@/lib/rounds/session-rounds";

const r = (roundNumber: number, over: Partial<SessionRound> = {}): SessionRound => ({
  id: roundNumber === 1 ? null : `r${roundNumber}`,
  roundNumber,
  kind: roundNumber === 1 ? "ai" : "manual",
  status: roundNumber === 1 ? "completed" : "ended",
  decision: "approved",
  score: 7,
  reportStatus: roundNumber === 1 ? null : "ready",
  ...over,
});

// The dev case that showed the bugs: R1 pending, R2 ended + approved, R3 an unscheduled draft.
const devCase = [r(1, { decision: "none" }), r(2), r(3, { status: "draft", decision: "none", score: null, reportStatus: "none" })];

describe("session round tabs (Round N)", () => {
  it("lists one tab per round, Round 3 included, labelled by its own number", () => {
    const tabs = buildSessionRoundTabs(devCase, "COMPLETED");
    assert.deepEqual(tabs.map((t) => t.label), ["Round 1", "Round 2", "Round 3"]);
    assert.equal(tabs[1].status, "Approved");
    assert.equal(tabs[1].score, "7.0");
    assert.equal(tabs[2].status, "Draft");
    assert.equal(tabs[2].score, null);
  });

  it("keeps Round 1 when the timeline has not loaded yet", () => {
    assert.deepEqual(buildSessionRoundTabs([], "IN_PROGRESS").map((t) => [t.label, t.status]), [["Round 1", "In progress"]]);
  });

  it("flags a finished round that still needs a decision, not one a later round already built on", () => {
    const tabs = buildSessionRoundTabs([r(1), r(2, { decision: "none" })], "COMPLETED");
    assert.equal(tabs[1].attention, true);
    const locked = buildSessionRoundTabs([r(1, { decision: "none" }), r(2, { status: "scheduled", decision: "none" })], "COMPLETED");
    assert.equal(locked[0].attention, false);
  });

  it("labels AI rounds and removed rounds", () => {
    const tabs = buildSessionRoundTabs([r(1), r(2, { kind: "ai", status: "invited", decision: "none" }), r(3, { status: "cancelled", decision: "none" })], "COMPLETED");
    assert.equal(tabs[1].kind, "AI");
    assert.equal(tabs[1].status, "Invited");
    assert.equal(tabs[2].status, "Removed");
  });
});

describe("default and ?round=", () => {
  it("opens the newest round that started, skipping a draft", () => {
    assert.equal(defaultSessionRound(devCase), 2);
    assert.equal(defaultSessionRound([r(1), r(2, { status: "draft", decision: "none" })]), 1);
    assert.equal(defaultSessionRound([r(1), r(2), r(3, { status: "scheduled", decision: "none" })]), 3);
  });

  it("honours ?round= for any existing round, else falls back", () => {
    assert.equal(resolveSessionRound("3", devCase), 3);
    assert.equal(resolveSessionRound("1", devCase), 1);
    assert.equal(resolveSessionRound("9", devCase), 2);
    assert.equal(resolveSessionRound("abc", devCase), 2);
    assert.equal(resolveSessionRound(null, []), 1);
  });

  it("parses and writes the param without touching others", () => {
    assert.equal(parseSessionRoundParam("12"), 12);
    assert.equal(parseSessionRoundParam("0"), null);
    assert.equal(parseSessionRoundParam("-1"), null);
    assert.equal(withSessionRoundParam("?session=abc", 3), "?session=abc&round=3");
    assert.equal(withSessionRoundParam("?session=abc&round=3", null), "?session=abc");
  });
});

describe("next step", () => {
  it("never asks to approve a round that a later round builds on", () => {
    assert.equal(sessionNextStep(devCase, "COMPLETED"), "Finish scheduling round 3");
  });
  it("offers the next round after an approval", () => {
    assert.equal(sessionNextStep([r(1), r(2)], "COMPLETED"), "Add round 3");
    assert.equal(sessionNextStep([r(1)], "COMPLETED"), "Add round 2");
    assert.equal(sessionNextStep([r(1, { decision: "none" })], "COMPLETED"), "Review Round 1 and approve or reject");
  });
  it("covers live, report and rejected states", () => {
    assert.equal(sessionNextStep([r(1), r(2, { status: "in_progress", decision: "none" })], "COMPLETED"), "Round 2 is live: join the room");
    assert.equal(sessionNextStep([r(1), r(2, { decision: "none", reportStatus: "generating" })], "COMPLETED"), "Round 2 report is being generated");
    assert.equal(sessionNextStep([r(1), r(2, { decision: "none" })], "COMPLETED"), "Review round 2 and decide");
    assert.equal(sessionNextStep([r(1), r(2, { decision: "rejected" })], "COMPLETED"), "Rejected after round 2");
  });
});

describe("polling", () => {
  it("polls scheduled manual rounds and pending reports, not finished chains", () => {
    assert.equal(roundsNeedPolling([r(1), r(2, { status: "scheduled", decision: "none" })]), true);
    assert.equal(roundsNeedPolling([r(1), r(2, { decision: "none", reportStatus: "pending" })]), true);
    assert.equal(roundsNeedPolling([r(1), r(2)]), false);
  });
});
