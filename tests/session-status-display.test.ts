import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  decisionDisplay,
  rescheduledDisplay,
  round1Display,
  round2Display,
  round2ReportDisplay,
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
    assert.equal(decisionDisplay("approved", true)?.label, "Approved");
    assert.equal(decisionDisplay("rejected", true)?.label, "Rejected");
    assert.equal(decisionDisplay("followup_sent", false)?.label, "Follow-up sent");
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

describe("sessions table: legend and wiring", () => {
  it("the legend covers the three columns and every tone has a style", () => {
    assert.deepEqual(STATUS_LEGEND.map((g) => g.column.split(" ")[0]), ["Round", "Decision", "Round"]);
    for (const g of STATUS_LEGEND) for (const s of g.items) assert.ok(STATUS_TONE_CLASS[s.tone], s.label);
  });
  it("the table has separate Round 1, Decision and Round 2 columns", () => {
    const src = readFileSync("src/components/interview/candidate-manager.tsx", "utf8");
    assert.match(src, /key: "status", label: "Round 1"/);
    assert.match(src, /key: "decision", label: "Decision"/);
    assert.match(src, /key: "round2", label: "Round 2"/);
    assert.match(src, /projectRoundMeta\.useQuery/);
    assert.match(src, /<StatusLegend \/>/);
    const r2 = readFileSync("src/server/routers/roundTwo.ts", "utf8");
    assert.match(r2, /attempts: 1/);
  });
});

function pick(s: { label: string; tone: string }) {
  return [s.label, s.tone];
}
