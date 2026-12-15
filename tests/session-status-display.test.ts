import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  decisionDisplay,
  rescheduledDisplay,
  round1Display,
  round2Display,
  round2ReportDisplay,
  statusColumnDisplays,
  STATUS_LEGEND,
  STATUS_TONE_CLASS,
} from "@/lib/session-status-display";

const now = Date.parse("2026-11-30T06:00:00Z");
const recent = new Date(now - 60_000).toISOString();

describe("sessions table: Round 1 column", () => {
  it("maps every session state to a clear label and tone", () => {
    assert.deepEqual(pick(round1Display(null, {}, now)), ["Not started", "neutral"]);
    assert.deepEqual(pick(round1Display(null, { linkExpired: true }, now)), ["Link expired", "danger"]);
    assert.deepEqual(pick(round1Display({ status: "COMPLETED" }, {}, now)), ["Completed", "success"]);
    assert.deepEqual(pick(round1Display({ status: "COMPLETED", endReason: "QUIT" }, {}, now)), ["Quit early", "warning"]);
    assert.deepEqual(pick(round1Display({ status: "IN_PROGRESS", interviewBeganAt: recent, lastActivityAt: recent }, {}, now)), ["In progress", "live"]);
    assert.deepEqual(pick(round1Display({ status: "IN_PROGRESS", interviewBeganAt: null, preflightStep: "consent_accepted", lastActivityAt: recent }, {}, now)), ["Setting up", "info"]);
    assert.deepEqual(pick(round1Display({ status: "IN_PROGRESS", interviewBeganAt: null, preflightStep: "link_opened", lastActivityAt: recent }, {}, now)), ["Opened link", "info"]);
    assert.deepEqual(pick(round1Display({ status: "ABANDONED", endReason: "NEVER_STARTED", interviewBeganAt: null }, {}, now)), ["Left in setup", "danger"]);
    assert.deepEqual(pick(round1Display({ status: "ABANDONED", interviewBeganAt: recent }, {}, now)), ["Abandoned", "danger"]);
    assert.deepEqual(pick(round1Display({ status: "DISQUALIFIED" }, {}, now)), ["Disqualified", "danger"]);
  });
  it("every label explains itself", () => {
    for (const s of [round1Display(null), round1Display({ status: "COMPLETED", endReason: "QUIT" })]) assert.ok(s.hint.length > 20);
    assert.match(round1Display({ status: "COMPLETED", endReason: "QUIT" }).hint, /before the last question/);
  });
});

describe("sessions table: Decision column", () => {
  it("separates the reviewer decision from the Round 1 result", () => {
    assert.equal(decisionDisplay("approved", true)?.label, "R1 Approved");
    assert.equal(decisionDisplay("rejected", true)?.label, "R1 Rejected");
    assert.equal(decisionDisplay("followup_sent", false)?.label, "R1 Follow-up sent");
    assert.equal(decisionDisplay("none", true)?.label, "Needs review");
    assert.equal(decisionDisplay("none", false), null, "nothing to decide before Round 1 is finished");
    assert.equal(decisionDisplay(null, false), null);
  });
});

describe("sessions table: Round 2 column", () => {
  it("covers every Round 2 state", () => {
    assert.equal(round2Display(null, false, now), null, "no Round 2 expected");
    assert.equal(round2Display(null, true, now)?.label, "Not scheduled");
    const r = (status: string, extra: Record<string, unknown> = {}) => ({ status, reportStatus: "none", scheduledAt: null, ...extra });
    assert.equal(round2Display(r("draft"), true, now)?.label, "Draft");
    assert.equal(round2Display(r("scheduled", { scheduledAt: "2026-12-01T06:00:00Z" }), true, now)?.label, "Scheduled");
    assert.equal(round2Display(r("scheduled", { scheduledAt: "2026-11-29T06:00:00Z", durationMin: 45 }), true, now)?.label, "Missed slot");
    assert.equal(round2Display(r("live"), true, now)?.label, "Live now");
    assert.equal(round2Display(r("ended"), true, now)?.label, "Ended");
    assert.equal(round2Display(r("no_show"), true, now)?.label, "No-show");
    assert.equal(round2Display(r("cancelled"), true, now)?.label, "Cancelled");
  });
  it("shows the report state only once the round has ended", () => {
    const base = { scheduledAt: null };
    assert.equal(round2ReportDisplay({ ...base, status: "ended", reportStatus: "ready" })?.label, "Report ready");
    assert.equal(round2ReportDisplay({ ...base, status: "ended", reportStatus: "generating" })?.label, "Report in progress");
    assert.equal(round2ReportDisplay({ ...base, status: "ended", reportStatus: "pending" })?.label, "Report in progress");
    assert.equal(round2ReportDisplay({ ...base, status: "ended", reportStatus: "failed" })?.label, "Report failed");
    assert.equal(round2ReportDisplay({ ...base, status: "live", reportStatus: "pending" }), null);
    assert.equal(round2ReportDisplay(null), null);
  });
  it("marks rescheduled candidates with the attempt number", () => {
    assert.equal(rescheduledDisplay({ status: "scheduled", reportStatus: "none", scheduledAt: null, attempts: 2 })?.label, "Attempt 2");
    assert.equal(rescheduledDisplay({ status: "scheduled", reportStatus: "none", scheduledAt: null, attempts: 1 }), null);
    assert.equal(rescheduledDisplay(null), null);
  });
});

describe("sessions table: Status column shows each round's actual state", () => {
  it("R1 complete + R2 scheduled → both labels (not R2-only lead)", () => {
    const { r1, r2 } = statusColumnDisplays(
      { status: "COMPLETED" },
      { status: "scheduled", reportStatus: "none", scheduledAt: "2026-12-01T06:00:00Z" },
      { approved: true },
      now,
    );
    assert.equal(r1.label, "Completed");
    assert.equal(r2?.label, "Scheduled");
  });
  it("R1 complete + R2 ended → Completed + Ended", () => {
    const { r1, r2 } = statusColumnDisplays(
      { status: "COMPLETED" },
      { status: "ended", reportStatus: "ready", scheduledAt: null },
      { approved: true },
      now,
    );
    assert.equal(r1.label, "Completed");
    assert.equal(r2?.label, "Ended");
  });
  it("R1 in progress, no R2 → only Round 1", () => {
    const { r1, r2 } = statusColumnDisplays(
      { status: "IN_PROGRESS", interviewBeganAt: recent, lastActivityAt: recent },
      null,
      { approved: false },
      now,
    );
    assert.equal(r1.label, "In progress");
    assert.equal(r2, null);
  });
  it("approved but R2 not booked → Completed + Not scheduled", () => {
    const { r1, r2 } = statusColumnDisplays({ status: "COMPLETED" }, null, { approved: true }, now);
    assert.equal(r1.label, "Completed");
    assert.equal(r2?.label, "Not scheduled");
  });
  it("R2 draft still shows (pending plan), not hidden", () => {
    const { r2 } = statusColumnDisplays(
      { status: "COMPLETED" },
      { status: "draft", reportStatus: "none", scheduledAt: null },
      { approved: true },
      now,
    );
    assert.equal(r2?.label, "Draft");
  });
  it("quit-early R1 uses Quit early, not Completed", () => {
    const { r1 } = statusColumnDisplays(
      { status: "COMPLETED", endReason: "QUIT" },
      { status: "scheduled", reportStatus: "none", scheduledAt: "2026-12-01T06:00:00Z" },
      { approved: true },
      now,
    );
    assert.equal(r1.label, "Quit early");
  });
});

describe("sessions table: legend and wiring", () => {
  it("the legend covers the three columns and every tone has a style", () => {
    assert.deepEqual(STATUS_LEGEND.map((g) => g.column.split(" ")[0]), ["Round", "Decision", "Round"]);
    for (const g of STATUS_LEGEND) for (const s of g.items) assert.ok(STATUS_TONE_CLASS[s.tone], s.label);
  });
  it("the interview table has the same Status, Round and Decision columns as All Sessions", () => {
    const src = readFileSync("src/components/interview/candidate-manager.tsx", "utf8");
    assert.match(src, /key: "status", label: "Status"/);
    assert.match(src, /key: "round2", label: "Round"/);
    assert.match(src, /key: "decision", label: "Decision"/);
    const all = readFileSync("src/app/(dashboard)/sessions/page.tsx", "utf8");
    for (const cell of ["<SessionStatusCell", "<RoundChipsCell", "<DecisionCell"]) {
      assert.ok(src.includes(cell), `interview table uses ${cell}`);
      assert.ok(all.includes(cell), `All Sessions uses ${cell}`);
    }
    assert.match(src, /round2Href=/);
    // Both tables use statusColumnDisplays so each round shows its actual state.
    assert.match(src, /statusColumnDisplays\(/);
    assert.match(all, /statusColumnDisplays\(/);
    assert.doesNotMatch(src, /latestRoundStatus\(/);
    assert.doesNotMatch(all, /latestRoundStatus\(/);
    // Round 2 per candidate now arrives with each server-paged row (candidate.list → loadRoundMeta).
    const router = readFileSync("src/server/routers/candidate.ts", "utf8");
    assert.match(router, /loadRoundMeta\(/);
    assert.match(src, /<StatusLegend \/>/);
    const scan = readFileSync("src/server/session-list-scan.ts", "utf8");
    assert.match(scan, /attempts: 1/);
  });
});

function pick(s: { label: string; tone: string }) {
  return [s.label, s.tone];
}
