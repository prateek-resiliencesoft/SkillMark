/**
 * Round 2 panel scorecard helpers (pure; used by the room, the interview page, the router and the report).
 *
 * The interviewer marks each rubric criterion 1-5 beside the AI's live suggestion
 * (score + reason + verified quote) and may add a note per criterion. AI scores are
 * suggestions only: they are never written into a human scorecard.
 */
import { ROUND2_RUBRIC, type LiveScoring, type Recommendation } from "./types";

export const CRITERION_NOTE_MAX = 2000;
/** Draft autosave delay after the last change. */
export const SCORECARD_AUTOSAVE_MS = 2000;

/**
 * Weight of the panel (interviewer) mark in the combined 1–5 score.
 * AI weight is `1 - PANEL_WEIGHT`. Change this one constant to retune.
 */
export const PANEL_WEIGHT = 0.5;

const RUBRIC: readonly string[] = ROUND2_RUBRIC;
const canonical = new Map(RUBRIC.map((c) => [c.toLowerCase(), c]));

/** Known rubric criteria only (case-insensitive key match), trimmed, ≤ CRITERION_NOTE_MAX, empty dropped. */
export function sanitizeCriterionNotes(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = canonical.get(String(k).trim().toLowerCase());
    if (!name || typeof v !== "string") continue;
    const text = v.replace(/\r\n?/g, "\n").trim().slice(0, CRITERION_NOTE_MAX);
    if (text) out[name] = text;
  }
  return out;
}

/** Rubric scores as whole numbers 1-5 (unknown criteria and bad values dropped). */
export function sanitizeRubricScores(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = canonical.get(String(k).trim().toLowerCase());
    const n = Number(v);
    if (!name || v == null || !Number.isFinite(n)) continue;
    out[name] = Math.min(5, Math.max(1, Math.round(n)));
  }
  return out;
}

export type ScorecardDraft = {
  scores: Record<string, number>;
  criterionNotes: Record<string, string>;
  recommendation: Recommendation | null;
  overallRating: number | null;
  strengths: string;
  concerns: string;
  comments: string;
};

/** Stable signature of a draft: autosave only when this changes. */
export function draftSignature(d: ScorecardDraft): string {
  const sortObj = (o: Record<string, unknown>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return JSON.stringify({
    s: sortObj(d.scores),
    n: sortObj(sanitizeCriterionNotes(d.criterionNotes)),
    r: d.recommendation,
    o: d.overallRating,
    st: d.strengths.trim(),
    c: d.concerns.trim(),
    m: d.comments.trim(),
  });
}

/** For the "Score" badge: how much of the scorecard is filled in. */
export function scorecardProgress(d: Pick<ScorecardDraft, "scores" | "recommendation">): {
  scored: number;
  total: number;
  hasRecommendation: boolean;
  complete: boolean;
} {
  const scored = RUBRIC.filter((c) => d.scores[c] != null).length;
  return { scored, total: RUBRIC.length, hasRecommendation: !!d.recommendation, complete: scored === RUBRIC.length && !!d.recommendation };
}

export type PanelCard = {
  name: string;
  scores?: unknown;
  criterionNotes?: unknown;
};

export type RubricComparisonRow = {
  criterion: string;
  ai: { score: number | null; reason: string; evidence?: string; verified?: boolean } | null;
  panel: { name: string; score: number | null; note: string }[];
  /** Mean of the panel's marks (null when nobody marked it). */
  panelAvg: number | null;
  /** panelAvg − AI score, rounded to 0.1 (null when either side is missing). */
  delta: number | null;
};

/** One row per rubric criterion: last live AI suggestion vs every submitted panel mark. */
export function buildRubricComparison(cards: readonly PanelCard[], ai: LiveScoring | null | undefined): RubricComparisonRow[] {
  return RUBRIC.map((criterion) => {
    const a = ai?.scores.find((s) => s.criterion.toLowerCase() === criterion.toLowerCase()) ?? null;
    const panel = cards.map((c) => ({
      name: c.name,
      score: sanitizeRubricScores(c.scores)[criterion] ?? null,
      note: sanitizeCriterionNotes(c.criterionNotes)[criterion] ?? "",
    }));
    const marks = panel.map((p) => p.score).filter((n): n is number => n != null);
    const panelAvg = marks.length ? Math.round((marks.reduce((x, y) => x + y, 0) / marks.length) * 10) / 10 : null;
    const aiScore = a?.score ?? null;
    return {
      criterion,
      ai: a ? { score: aiScore, reason: a.reason, evidence: a.evidence, verified: a.verified } : null,
      panel,
      panelAvg,
      delta: panelAvg != null && aiScore != null ? Math.round((panelAvg - aiScore) * 10) / 10 : null,
    };
  });
}

/** Combined 1–5 mark. Missing side → other side only. Both missing → null. */
export function combinedMark(
  panel: number | null | undefined,
  ai: number | null | undefined,
  panelWeight = PANEL_WEIGHT,
): number | null {
  const w = Math.min(1, Math.max(0, panelWeight));
  if (panel != null && ai != null) return Math.round((w * panel + (1 - w) * ai) * 10) / 10;
  if (panel != null) return panel;
  if (ai != null) return ai;
  return null;
}

/** Apply manager AI mark overrides onto a live rubric (does not mutate input). */
export function applyAiRubricOverrides(
  ai: LiveScoring | null | undefined,
  overrides: Record<string, number> | null | undefined,
): LiveScoring | null {
  if (!ai) return null;
  const clean = sanitizeRubricScores(overrides ?? {});
  if (!Object.keys(clean).length) return ai;
  return {
    ...ai,
    scores: RUBRIC.map((criterion) => {
      const existing = ai.scores.find((s) => s.criterion.toLowerCase() === criterion.toLowerCase());
      const override = clean[criterion];
      if (override == null && !existing) {
        return { criterion, score: null, reason: "" };
      }
      return {
        criterion,
        score: override ?? existing?.score ?? null,
        reason: existing?.reason ?? (override != null ? "Manager override" : ""),
        evidence: existing?.evidence,
        verified: existing?.verified,
      };
    }),
  };
}

/** Mean of per-criterion combined marks (null when nothing to average). */
export function headlineCombinedMark(rows: readonly RubricComparisonRow[], panelWeight = PANEL_WEIGHT): number | null {
  const vals = rows
    .map((r) => combinedMark(r.panelAvg, r.ai?.score ?? null, panelWeight))
    .filter((n): n is number => n != null);
  if (!vals.length) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

/** Wording for how far the panel is from the AI on one criterion. */
export function agreementLabel(delta: number | null): "aligned" | "higher" | "lower" | null {
  if (delta == null) return null;
  if (Math.abs(delta) < 1) return "aligned";
  return delta > 0 ? "higher" : "lower";
}

/** One-line guidance under each rubric criterion. */
export const RUBRIC_HINTS: Record<string, string> = {
  "Technical depth": "Accuracy and depth in their stack and past work",
  "Problem solving": "Breaks problems down and reasons about trade-offs",
  Communication: "Clear, structured, answers the question asked",
  Ownership: "Drives outcomes; owns decisions and mistakes",
  "Culture fit": "Collaboration, values and working style",
};

/** Label for each mark on the 1-5 rubric scale. */
export const MARK_LABELS: Record<number, string> = {
  1: "Weak",
  2: "Below the bar",
  3: "Meets the bar",
  4: "Strong",
  5: "Exceptional",
};
