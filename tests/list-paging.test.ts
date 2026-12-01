import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CANDIDATE_LIST_ALL_WITH_SESSION,
  CANDIDATE_LIST_COLUMNS,
  CANDIDATE_LIST_WITH_SESSION,
  SESSION_LIST_COLUMNS,
  SESSION_LIST_WITH_MESSAGE_COUNT,
  WALKIN_SESSION_LIST,
  WALKIN_SESSION_LIST_ALL,
} from "../src/lib/session-list-select";
import { compactListCandidate, compactListInsights, compactListSession, listMessageCount } from "../src/lib/list-row-compact";
import { chunkIds, ilikeTerm, paginateRows, scanAll, LIST_SCAN_CHUNK } from "../src/lib/list-paging";
import { filterAndSortAllSessions, toCandidateRow, toWalkInRow } from "../src/lib/session-lists/all-sessions";
import {
  filterAndSortInterviewSessions,
  toInterviewCandidateRow,
  toInterviewWalkInRow,
} from "../src/lib/session-lists/interview-sessions";
import { filterAndSortInterviews } from "../src/lib/session-lists/interviews";

/** Top-level select items (outside embeds), e.g. "insights" or "profileCvPath:profile->>cvPath". */
function topLevelItems(select: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of select) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

describe("list selects never ship the CV, the full report or every message id", () => {
  const lists = {
    SESSION_LIST_COLUMNS,
    CANDIDATE_LIST_COLUMNS,
    CANDIDATE_LIST_WITH_SESSION,
    CANDIDATE_LIST_ALL_WITH_SESSION,
    WALKIN_SESSION_LIST,
    WALKIN_SESSION_LIST_ALL,
    SESSION_LIST_WITH_MESSAGE_COUNT,
  };
  for (const [name, sel] of Object.entries(lists)) {
    it(name, () => {
      assert.doesNotMatch(sel, /resumeMarkdown/);
      assert.doesNotMatch(sel, /(^|[\s,(])\*([\s,]|$)/, "no select-all");
      assert.doesNotMatch(sel, /messages\(id\)/);
      assert.doesNotMatch(sel, /tailoredQuestions|inviteMessages|revokedInviteTokens/);
      for (const item of topLevelItems(sel)) {
        assert.notEqual(item, "insights", "full insights column");
        assert.notEqual(item, "themes", "themes column");
        assert.notEqual(item, "profile", "full profile column");
      }
    });
  }
  it("walk-in and per-interview lists count messages instead", () => {
    assert.match(WALKIN_SESSION_LIST, /messages\(count\)/);
    assert.match(SESSION_LIST_WITH_MESSAGE_COUNT, /messages\(count\)/);
  });
  it("routers use the slim selects and no longer list session ids per interview", () => {
    const iv = readFileSync("src/server/routers/interview.ts", "utf8");
    assert.match(iv, /questions\(count\), sessions\(count\)/);
    const batch = readFileSync("src/server/routers/batch.ts", "utf8");
    assert.doesNotMatch(batch, /"\*, session:sessions/);
    assert.match(batch, /CANDIDATE_LIST_COLUMNS/);
  });
});

describe("compact list rows", () => {
  it("drops the CV text but keeps hasResume and the batch-table profile fields", () => {
    const row = compactListCandidate({
      id: "c1",
      name: "Asha",
      profile: { resumeMarkdown: "x".repeat(50_000), headline: "Dev", techStack: ["ts"], fileName: "cv.pdf" },
      tailoredQuestions: [{ text: "q" }],
    });
    const json = JSON.stringify(row);
    assert.ok(!json.includes("xxxx"), "no CV text");
    assert.equal((row as { hasResume?: boolean }).hasResume, true);
    assert.deepEqual((row as { profile: unknown }).profile, {
      fileName: "cv.pdf",
      headline: "Dev",
      techStack: ["ts"],
      projects: [],
    });
    assert.equal((row as Record<string, unknown>).tailoredQuestions, undefined);
  });
  it("reads JSON-path aliases from the slim select", () => {
    const row = compactListCandidate({ id: "c", profileCvPath: "org/x.pdf", profileFileName: null }) as Record<string, unknown>;
    assert.equal(row.hasResume, true);
    assert.equal(row.profileCvPath, undefined);
  });
  it("keeps only scores and labels of the report", () => {
    const s = compactListSession({
      id: "s1",
      status: "COMPLETED",
      listQuestionEvals: [{ question: "Q1", score: 8, reasoning: "long text", evidence: ["a"] }],
      listCriteriaEvals: [{ name: "TS", score: 6, notes: "n" }],
      listCodeEvals: null,
      listCaptureFailure: null,
      messages: [{ count: 12 }],
    }) as Record<string, unknown>;
    assert.deepEqual(s.insights, {
      questionEvaluations: [{ score: 8, question: "Q1" }],
      criteriaEvaluations: [{ score: 6, name: "TS" }],
    });
    assert.deepEqual(s._count, { messages: 12 });
    assert.equal(s.listQuestionEvals, undefined);
    assert.equal(s.messages, undefined);
  });
  it("flags capture failures and handles empty insights", () => {
    assert.deepEqual(compactListInsights({ listCaptureFailure: { reason: "x" } }), { captureFailure: true });
    assert.equal(compactListInsights({}), null);
  });
  it("counts messages from count embeds or legacy id arrays", () => {
    assert.equal(listMessageCount([{ count: 3 }]), 3);
    assert.equal(listMessageCount([{ id: "a" }, { id: "b" }]), 2);
    assert.equal(listMessageCount(null), 0);
  });
});

describe("paging helpers", () => {
  const rows = Array.from({ length: 23 }, (_, i) => i);
  it("returns one page with an exact total", () => {
    const p = paginateRows(rows, 1, 10);
    assert.deepEqual(p.rows, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    assert.equal(p.total, 23);
    assert.equal(p.pageCount, 3);
  });
  it("clamps a page past the end instead of returning nothing", () => {
    const p = paginateRows(rows, 9, 10);
    assert.equal(p.page, 2);
    assert.deepEqual(p.rows, [20, 21, 22]);
  });
  it("export mode returns every filtered row and keeps the truncated flag", () => {
    const p = paginateRows(rows, 0, 10, { all: true, truncated: true });
    assert.equal(p.rows.length, 23);
    assert.equal(p.truncated, true);
  });
  it("scanAll reads every chunk and reports when it hit the cap", async () => {
    const data = Array.from({ length: 2500 }, (_, i) => ({ i }));
    const calls: [number, number][] = [];
    const make = () => ({
      range: async (from: number, to: number) => {
        calls.push([from, to]);
        // Mimic PostgREST db-max-rows = 1000.
        return { data: data.slice(from, Math.min(to + 1, from + 1000)), error: null };
      },
    });
    const all = await scanAll(make, 5000);
    assert.equal(all.rows.length, 2500);
    assert.equal(all.truncated, false);
    assert.equal(calls[0][1] - calls[0][0] + 1, LIST_SCAN_CHUNK);
    const capped = await scanAll(make, 2000);
    assert.equal(capped.rows.length, 2000);
    assert.equal(capped.truncated, true, "never drops rows silently");
  });
  it("chunks id lists and escapes search terms for PostgREST", () => {
    assert.deepEqual(chunkIds([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.equal(ilikeTerm("  a,b(c)%_ "), "*a b c*");
    assert.equal(ilikeTerm("   "), "");
  });
});

describe("server-side filters keep the old client semantics", () => {
  const iv = { id: "iv1", title: "Backend Engineer", jobRole: "Backend", objective: "" };
  const candidates = [
    toCandidateRow({ id: "c1", name: "Asha", email: "asha@x.io", interview: iv, createdAt: "2026-11-01T00:00:00Z", session: { id: "s1", status: "COMPLETED", startedAt: "2026-11-02T00:00:00Z", insights: { questionEvaluations: [{ score: 9 }] } } }),
    toCandidateRow({ id: "c2", name: "Ravi", email: "ravi@x.io", interview: iv, createdAt: "2026-11-03T00:00:00Z", decisionStatus: "approved", session: { id: "s2", status: "COMPLETED", startedAt: "2026-11-04T00:00:00Z", insights: { questionEvaluations: [{ score: 4 }] } } }),
    toCandidateRow({ id: "c3", name: "Neha", email: "neha@x.io", interview: iv, createdAt: "2026-11-05T00:00:00Z", session: null }),
  ];
  const walkIn = toWalkInRow({ id: "w1", participantName: "Walk In", participantEmail: "w@x.io", status: "ABANDONED", interviewId: "iv1", interview: iv, createdAt: "2026-11-06T00:00:00Z", startedAt: "2026-11-06T00:00:00Z" });
  const all = [...candidates, walkIn];

  it("All Sessions: search, status and score sort", () => {
    assert.deepEqual(filterAndSortAllSessions(all, { search: "RAVI" }, new Set()).map((r) => r.id), ["c2"]);
    assert.deepEqual(filterAndSortAllSessions(all, { status: "APPROVED" }, new Set()).map((r) => r.id), ["c2"]);
    assert.deepEqual(filterAndSortAllSessions(all, { status: "NOT_STARTED" }, new Set()).map((r) => r.id), ["c3"]);
    assert.deepEqual(
      filterAndSortAllSessions(all, { status: "COMPLETED", sortKey: "score", sortDir: "desc" }, new Set()).map((r) => r.id),
      ["c1", "c2"],
    );
    assert.deepEqual(filterAndSortAllSessions(all, { round: 2 }, new Set(["c2"])).map((r) => r.id), ["c2"]);
    assert.deepEqual(
      filterAndSortAllSessions(all, { since: "2026-11-04T00:00:00Z" }, new Set()).map((r) => r.id).sort(),
      ["c2", "w1"],
    );
  });

  it("Interview sessions tab: decision filter and source sort", () => {
    const rows = [
      ...candidates.map((c) => toInterviewCandidateRow({ ...c, decisionStatus: c.decisionStatus })),
      toInterviewWalkInRow({ id: "w1", participantName: "Walk In", participantEmail: "w@x.io", status: "ABANDONED" }),
    ];
    assert.deepEqual(filterAndSortInterviewSessions(rows, { decision: "approved" }).map((r) => r.id), ["c2"]);
    assert.deepEqual(filterAndSortInterviewSessions(rows, { status: "ABANDONED" }).map((r) => r.id), ["w1"]);
    assert.equal(filterAndSortInterviewSessions(rows, { sortKey: "source", sortDir: "desc" })[0].id, "w1");
  });

  it("Interviews: search, link status and session-count sort", () => {
    const ivs = [
      { id: "a", title: "Alpha", createdAt: "2026-01-01", publicSlug: "a", isActive: true, requireInvite: false, _count: { questions: 1, sessions: 5 } },
      { id: "b", title: "Beta", description: "alpha team", createdAt: "2026-02-01", publicSlug: null, isActive: true, requireInvite: true, _count: { questions: 2, sessions: 0 } },
    ];
    assert.deepEqual(filterAndSortInterviews(ivs, { search: "alpha" }, new Set()).map((r) => r.id), ["a", "b"]);
    assert.deepEqual(filterAndSortInterviews(ivs, { status: "SHAREABLE" }, new Set()).map((r) => r.id), ["a"]);
    assert.deepEqual(filterAndSortInterviews(ivs, { sortKey: "sessions", sortDir: "asc" }, new Set()).map((r) => r.id), ["b", "a"]);
    assert.deepEqual(filterAndSortInterviews(ivs, { round: 1 }, new Set()).map((r) => r.id), ["a"]);
  });
});
