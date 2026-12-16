import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  CRITERION_NOTE_MAX,
  PANEL_WEIGHT,
  SCORECARD_AUTOSAVE_MS,
  agreementLabel,
  applyAiRubricOverrides,
  buildRubricComparison,
  combinedMark,
  draftSignature,
  headlineCombinedMark,
  sanitizeCriterionNotes,
  sanitizeRubricScores,
  scorecardProgress,
  type ScorecardDraft,
} from "@/lib/round-two/scorecard";
import { ROUND2_RUBRIC, type LiveScoring } from "@/lib/round-two/types";

const src = (p: string) => readFileSync(p, "utf8");
const section = (text: string, start: string, end: string) => {
  const i = text.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = text.indexOf(end, i + start.length);
  return text.slice(i, j < 0 ? undefined : j);
};

const draft = (over: Partial<ScorecardDraft> = {}): ScorecardDraft => ({
  scores: {},
  criterionNotes: {},
  recommendation: null,
  overallRating: null,
  strengths: "",
  concerns: "",
  comments: "",
  ...over,
});

const ai: LiveScoring = {
  scores: [
    { criterion: "Technical depth", score: 4, reason: "Explained the cache design", evidence: "we used write-through", verified: true },
    { criterion: "communication", score: 2, reason: "Rambled", evidence: "", verified: false },
  ],
  recommendation: "yes",
  confidence: 0.7,
  summary: "Solid",
} as unknown as LiveScoring;

describe("scorecard helpers", () => {
  it("criterion notes: rubric keys only (case-insensitive), trimmed, capped, empties dropped", () => {
    const out = sanitizeCriterionNotes({
      "technical DEPTH": "  deep on caching  ",
      Communication: "   ",
      Hacking: "unknown key",
      Ownership: "x".repeat(CRITERION_NOTE_MAX + 50),
      "Culture fit": 42,
    });
    assert.deepEqual(Object.keys(out).sort(), ["Ownership", "Technical depth"]);
    assert.equal(out["Technical depth"], "deep on caching");
    assert.equal(out.Ownership.length, CRITERION_NOTE_MAX);
    assert.deepEqual(sanitizeCriterionNotes(null), {});
    assert.deepEqual(sanitizeCriterionNotes(["a"]), {});
  });

  it("rubric scores: rubric keys only, whole numbers clamped to 1-5", () => {
    assert.deepEqual(sanitizeRubricScores({ "technical depth": 9, Communication: 0, Ownership: 3.6, Bogus: 4, "Culture fit": "x" }), {
      "Technical depth": 5,
      Communication: 1,
      Ownership: 4,
    });
  });

  it("draft signature ignores key order and surrounding whitespace", () => {
    const a = draftSignature(draft({ scores: { Ownership: 3, Communication: 4 }, strengths: "good " }));
    const b = draftSignature(draft({ scores: { Communication: 4, Ownership: 3 }, strengths: " good" }));
    assert.equal(a, b);
    assert.notEqual(a, draftSignature(draft({ scores: { Communication: 4, Ownership: 2 }, strengths: "good" })));
  });

  it("progress needs every criterion and a recommendation", () => {
    const all = Object.fromEntries(ROUND2_RUBRIC.map((c) => [c, 3]));
    assert.deepEqual(scorecardProgress({ scores: { Ownership: 3 }, recommendation: null }), {
      scored: 1,
      total: ROUND2_RUBRIC.length,
      hasRecommendation: false,
      complete: false,
    });
    assert.equal(scorecardProgress({ scores: all, recommendation: null }).complete, false);
    assert.equal(scorecardProgress({ scores: all, recommendation: "yes" }).complete, true);
  });

  it("comparison: one row per rubric criterion, panel average and delta vs AI", () => {
    const rows = buildRubricComparison(
      [
        { name: "Asha", scores: { "Technical depth": 5, Communication: 4 }, criterionNotes: { "Technical depth": "great" } },
        { name: "Ravi", scores: { "Technical depth": 4 } },
      ],
      ai,
    );
    assert.deepEqual(rows.map((r) => r.criterion), [...ROUND2_RUBRIC]);
    const tech = rows.find((r) => r.criterion === "Technical depth")!;
    assert.equal(tech.ai?.score, 4);
    assert.equal(tech.ai?.evidence, "we used write-through");
    assert.equal(tech.panelAvg, 4.5);
    assert.equal(tech.delta, 0.5);
    assert.equal(tech.panel[0].note, "great");
    assert.equal(tech.panel[1].score, 4);
    const comm = rows.find((r) => r.criterion === "Communication")!;
    assert.equal(comm.ai?.score, 2, "AI criterion matched case-insensitively");
    assert.equal(comm.delta, 2);
    const own = rows.find((r) => r.criterion === "Ownership")!;
    assert.equal(own.ai, null);
    assert.equal(own.panelAvg, null);
    assert.equal(own.delta, null);
    assert.equal(buildRubricComparison([], null).every((r) => r.ai === null && r.panel.length === 0), true);
  });

  it("agreement wording", () => {
    assert.equal(agreementLabel(null), null);
    assert.equal(agreementLabel(0.5), "aligned");
    assert.equal(agreementLabel(-0.9), "aligned");
    assert.equal(agreementLabel(1), "higher");
    assert.equal(agreementLabel(-2), "lower");
  });

  it("combined mark is 50/50 panel+AI by default; PANEL_WEIGHT is the dial", () => {
    assert.equal(PANEL_WEIGHT, 0.5);
    assert.equal(combinedMark(4, 2), 3);
    assert.equal(combinedMark(5, 5), 5);
    assert.equal(combinedMark(4, null), 4, "panel only when AI missing");
    assert.equal(combinedMark(null, 3), 3, "AI only when panel missing");
    assert.equal(combinedMark(null, null), null);
    assert.equal(combinedMark(5, 1, 1), 5, "full panel weight");
    assert.equal(combinedMark(5, 1, 0), 1, "full AI weight");
  });

  it("AI rubric overrides replace live AI scores for display/combined", () => {
    const merged = applyAiRubricOverrides(ai, { "Technical depth": 5, Communication: 3 });
    assert.equal(merged?.scores.find((s) => s.criterion === "Technical depth")?.score, 5);
    assert.equal(merged?.scores.find((s) => s.criterion.toLowerCase() === "communication")?.score, 3);
    assert.equal(applyAiRubricOverrides(null, { Ownership: 4 }), null);
  });

  it("headline combined averages available criterion combined marks", () => {
    const rows = buildRubricComparison(
      [{ name: "Asha", scores: { "Technical depth": 4, Communication: 4 } }],
      applyAiRubricOverrides(ai, null),
    );
    // tech: (4+4)/2=4, comm: (4+2)/2=3 → avg 3.5
    assert.equal(headlineCombinedMark(rows), 3.5);
    assert.equal(headlineCombinedMark(buildRubricComparison([], null)), null);
  });
});

describe("scorecard wiring", () => {
  it("migration 59 adds criterionNotes jsonb, keeps RLS/grants and reloads PostgREST", () => {
    const sql = src("db/init/59-round-two-scorecard-criterion-notes.sql");
    assert.match(sql, /ADD COLUMN IF NOT EXISTS "criterionNotes" jsonb NOT NULL DEFAULT '\{\}'::jsonb/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /GRANT ALL[\s\S]*service_role/);
    assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
    // db-migrate.sh applies every numbered db/init file (only 00/01 are skipped).
    const mig = src("scripts/db-migrate.sh");
    assert.match(mig, /db\/init/);
  });

  it("saveScorecard: optional sanitised criterionNotes, observers blocked, submit needs a recommendation", () => {
    const r = section(src("src/server/routers/roundTwo.ts"), "saveScorecard: protectedProcedure", "board: protectedProcedure");
    assert.match(r, /criterionNotes: z\.record\(z\.string\(\)\.max\(80\), z\.string\(\)\.max\(CRITERION_NOTE_MAX\)\)\.optional\(\)/);
    assert.match(r, /input\.criterionNotes !== undefined \? \{ criterionNotes: sanitizeCriterionNotes\(input\.criterionNotes\) \}/);
    assert.match(r, /scores: sanitizeRubricScores\(input\.scores\)/);
    assert.match(r, /access\.role === "observer"\) throw new TRPCError\(\{ code: "FORBIDDEN"/);
    assert.match(r, /input\.submit && !input\.recommendation/);
    assert.match(r, /return \{ ok: true, savedAt, submittedAt: row\.submittedAt \}/);
  });

  it("scorecard panel: 2 s draft autosave, explicit submit, AI analysis beside each mark", () => {
    const p = src("src/components/round-two/scorecard-panel.tsx");
    assert.equal(SCORECARD_AUTOSAVE_MS, 2000);
    assert.match(p, /setTimeout\(\(\) => void saveDraft\(\), SCORECARD_AUTOSAVE_MS\)/);
    assert.match(p, /payloadOf\(d, false\)/);
    assert.match(p, /payloadOf\(draft, true\)/);
    assert.match(p, /if \(!draft\.recommendation\) return;/);
    assert.match(p, /const autosaveOn = !readOnly && !submittedAt;/);
    assert.match(p, /Saving/);
    assert.match(p, /Saved/);
    assert.match(p, /ai\.reason/);
    assert.match(p, /ai\.evidence/);
    assert.match(p, /role="radiogroup" aria-label=\{`Your mark for \$\{criterion\}`\}/);
    assert.match(p, /Submit scorecard/);
  });

  it("live sidebar: still opens on Copilot, Score badge and Copilot shortcut", () => {
    const s = src("src/components/round-two/room/panel-sidebar.tsx");
    assert.match(s, /useState<[^>]*>\("copilot"\)|useState\("copilot"\)/);
    assert.match(s, /scorecardProgress/);
    assert.match(s, /Open Score/);
    assert.match(s, /<RoundTwoScorecard/);
  });

  it("end screen and interview page pass the last live AI rubric", () => {
    const room = src("src/app/r2/[id]/room/page.tsx");
    assert.match(room, /myRole !== "observer" && \(/);
    assert.match(room, /aiScores=\{endLive\.data\?\.liveScores \?\? null\}/);
    assert.match(room, /layout="wide"/);
    const page = src("src/app/(dashboard)/round-two/[id]/page.tsx");
    assert.match(page, /<RoundTwoScorecard/);
    assert.match(page, /aiScores=\{live\.data\?\.liveScores \?\? null\}/);
    assert.match(page, /<PanelVsAi/);
  });

  it("report carries panel rubric scores, criterion notes and the last live AI rubric; view shows both blocks", () => {
    const rep = src("src/server/round-two/report.ts");
    assert.match(rep, /criterionNotes/);
    assert.match(rep, /\.eq\("kind", "scores"\)/);
    assert.match(rep, /liveRubric: s\.liveRubric \?\? null|report\.liveRubric|liveRubric:/);
    const view = src("src/components/round-two/report-view.tsx");
    assert.match(view, /Marks · AI vs interviewer · 1–5/);
    assert.match(view, /Job Skills · 1–10/);
    assert.match(view, /<PanelVsAi|<EditableCombinedMarks/);
    assert.match(view, /Not submitted/);
  });

  it("Re-analyse + AI override mutation + editable marks on result page", () => {
    const page = src("src/app/(dashboard)/round-two/[id]/page.tsx");
    assert.match(page, /Re-analyse/);
    assert.match(page, /canEditMarks=\{myRole !== "observer"\}/);
    assert.match(page, /<EditableCombinedMarks|<RoundTwoReportView/);
    const router = src("src/server/routers/roundTwo.ts");
    assert.match(router, /saveAiRubricOverrides: protectedProcedure/);
    assert.match(router, /aiRubricOverrides: sanitizeRubricScores/);
    const edit = src("src/components/round-two/editable-combined-marks.tsx");
    assert.match(edit, /PANEL_WEIGHT/);
    assert.match(edit, /headlineCombinedMark/);
  });
});
