import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadErrorRows } from "@/server/error-logs";

type Row = Record<string, unknown>;

/** Minimal PostgREST-style fake: filters are ignored except `in`, tables return canned rows. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "or", "gte", "lt", "order"]) q[m] = () => q;
    q.in = (col: string, ids: string[]) => {
      rows = rows.filter((r) => ids.includes(String(r[col])));
      return q;
    };
    q.range = (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null });
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res);
    return q;
  };
  return { from } as unknown as Parameters<typeof loadErrorRows>[0];
}

const QUOTA =
  "AI quota exhausted: every configured key failed and at least one hit its quota / rate limit (gemini/org#1, gemini/env#1). Last error: Google Gemini rate/quota limit (429)";

describe("Error Logs include failed ai_runs", () => {
  it("shows a Round 2 plan failure with org, candidate and round title", async () => {
    const db = fakeDb({
      session_error_logs: [],
      ai_runs: [
        { id: "r1", organizationId: "o1", flow: "round2-plan", subjectType: "round_two", subjectId: "11111111-1111-1111-1111-111111111111", error: QUOTA, startedAt: "2026-12-03T06:24:00Z" },
        { id: "r2", organizationId: "o1", flow: "question-generation", subjectType: null, subjectId: null, error: "boom", startedAt: "2026-12-03T06:25:00Z" },
      ],
      round_two_interviews: [{ id: "11111111-1111-1111-1111-111111111111", organizationId: "o1", candidateId: "c1", title: "Round 2: Asha" }],
      candidates: [{ id: "c1", name: "Asha" }],
      organizations: [{ id: "o1", name: "Acme" }],
    });
    const { rows } = await loadErrorRows(db, "2026-12-03T00:00:00Z", "2026-12-04T00:00:00Z");
    assert.equal(rows.length, 2);
    const plan = rows.find((r) => r.id === "ai_run:r1")!;
    assert.equal(plan.category, "rate_limit");
    assert.equal(plan.severity, "critical");
    assert.equal(plan.source, "ai_runs/round2-plan");
    assert.equal(plan.subjectKind, "round_two");
    assert.equal(plan.organizationName, "Acme");
    assert.equal(plan.candidateName, "Asha");
    assert.equal(plan.interviewTitle, "Round 2: Asha");
    const gen = rows.find((r) => r.id === "ai_run:r2")!;
    assert.equal(gen.category, "ai");
    assert.equal(gen.interviewTitle, "Question set generation");
  });
});
