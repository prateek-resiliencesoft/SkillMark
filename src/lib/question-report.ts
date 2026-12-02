/**
 * Question-by-question list of a session report.
 *
 * The AI summary only evaluates what it chooses to, so it often leaves out the
 * general / HR / question-bank questions (name, CTC, location, bond …). The
 * report must list every question that was asked, in the order the interview
 * runs them, with those unscored ones marked "Not scored" and no marks. This
 * merges the interview's saved questions with the AI's evaluations.
 * Pure: shared by the summary generator (persisted) and the report builder
 * (older sessions).
 */
import { findEarlyAnswerForQuestion, normalizeMatchText, textsOverlap } from "@/lib/question-conditions";
import { isQuestionTextExcluded } from "@/lib/premade-sections";
import { applyQuestionScoreExclusions } from "@/lib/session-score";
import { screeningTopic } from "@/lib/voice/answered-ledger";

export type PlannedQuestion = {
  text: string;
  order?: number | null;
  type?: string | null;
  description?: string | null;
  validationRules?: unknown;
  skipIf?: unknown;
};

type Msg = { role: string; content: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Evaluation = Record<string, any>;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();

/** Index of the interviewer message that asked `question` (best effort), or -1. */
export function findQuestionMessageIndex(question: string, messages: Msg[]): number {
  const key = norm(question).slice(0, 48);
  if (!key) return -1;
  const words = key.split(" ").filter((w) => w.length > 3);
  let qIdx = messages.findIndex((m) => m.role.toUpperCase() !== "USER" && norm(m.content).includes(key));
  if (qIdx < 0 && words.length >= 3) {
    let best = -1;
    let bestHits = 0;
    messages.forEach((m, i) => {
      if (m.role.toUpperCase() === "USER") return;
      const c = norm(m.content);
      const hits = words.filter((w) => c.includes(w) || (w.length >= 6 && c.includes(w.slice(0, 6)))).length;
      if (hits > bestHits) {
        bestHits = hits;
        best = i;
      }
    });
    if (bestHits >= Math.ceil(words.length * 0.6)) qIdx = best;
  }
  if (qIdx < 0) {
    const topic = screeningTopic(question);
    if (topic === "relocation") {
      qIdx = messages.findIndex(
        (m) =>
          m.role.toUpperCase() !== "USER" &&
          (/\brelocat/i.test(m.content) || screeningTopic(m.content) === "relocation"),
      );
    } else if (topic) {
      qIdx = messages.findIndex(
        (m) => m.role.toUpperCase() !== "USER" && screeningTopic(m.content) === topic,
      );
    }
  }
  return qIdx;
}

function sameQuestion(a: string, b: string): boolean {
  return normalizeMatchText(a) === normalizeMatchText(b) || textsOverlap(a, b);
}

function evalRichness(ev: Evaluation): number {
  let score = 0;
  if (ev.score != null && Number.isFinite(Number(ev.score))) score += 4;
  if (typeof ev.evaluation === "string" && ev.evaluation.trim()) score += 2;
  if (Array.isArray(ev.highlights) && ev.highlights.length > 0) score += 1;
  if (Array.isArray(ev.improvements) && ev.improvements.length > 0) score += 1;
  return score;
}

function pickBestEval(candidates: Evaluation[]): Evaluation | null {
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestScore = evalRichness(best);
  for (let i = 1; i < candidates.length; i++) {
    const s = evalRichness(candidates[i]);
    if (s > bestScore) {
      best = candidates[i];
      bestScore = s;
    }
  }
  return best;
}

/**
 * Every question asked, in the interview's question order. Evaluations that
 * match no saved question (AI follow-ups) are kept after them. Preset / bank /
 * general questions are always "Not scored" with no marks; only AI-generated
 * questions keep their score.
 */
export function mergeQuestionEvaluations(args: {
  planned: PlannedQuestion[] | null | undefined;
  evaluations: Evaluation[] | null | undefined;
  /** Texts of preset / bank questions (see collectExcludedScoreTexts). */
  excludedTexts: string[];
  messages: Msg[];
}): Evaluation[] {
  const evals = Array.isArray(args.evaluations) ? args.evaluations.filter((e) => e && typeof e === "object") : [];
  const planned = (args.planned ?? [])
    .filter((q) => typeof q?.text === "string" && q.text.trim())
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (planned.length === 0) return applyQuestionScoreExclusions(evals, args.excludedTexts);

  const userMessages = args.messages
    .filter((m) => m.role.toUpperCase() === "USER")
    .map((m) => m.content);
  const used = new Set<number>();
  const matchedByRow: Evaluation[][] = planned.map(() => []);

  // Pass 1: exact normalized wording (or explicit 1-based questionIndex that doesn't collide with another planned question).
  planned.forEach((q, idx) => {
    const qNorm = normalizeMatchText(q.text);
    evals.forEach((e, i) => {
      if (used.has(i)) return;
      const eText = String(e.question ?? "");
      const exactText = normalizeMatchText(eText) === qNorm;
      const explicitIdx =
        Number(e.questionIndex) === idx + 1 &&
        !planned.some((other, j) => j !== idx && sameQuestion(eText, other.text));
      if (exactText || explicitIdx) {
        used.add(i);
        matchedByRow[idx].push(e);
      }
    });
  });

  // Pass 2: absorb reworded/typo-corrected/shortened matches (including duplicates on already-stored reports).
  planned.forEach((q, idx) => {
    evals.forEach((e, i) => {
      if (used.has(i)) return;
      if (sameQuestion(String(e.question ?? ""), q.text)) {
        used.add(i);
        matchedByRow[idx].push(e);
      }
    });
  });

  const rows = planned.map((q, idx) => {
    const ev = pickBestEval(matchedByRow[idx]);
    const excluded = isQuestionTextExcluded(q.text, args.excludedTexts, q);
    const asked = findQuestionMessageIndex(q.text, args.messages) >= 0;
    const early = !asked ? findEarlyAnswerForQuestion({ text: q.text, skipIf: q.skipIf }, userMessages) : null;
    return { q, ev, excluded, asked, early };
  });

  // Questions after the last one that was reached were never asked: leave them out.
  let lastReached = -1;
  rows.forEach((r, i) => {
    if (r.ev || r.asked || r.early) lastReached = i;
  });

  const out: Evaluation[] = [];
  rows.forEach((r, i) => {
    if (r.ev) {
      const filledEval =
        !String(r.ev.evaluation ?? "").trim() && r.early
          ? `Answered earlier in conversation: "${r.early.snippet}"`
          : r.ev.evaluation;
      out.push(
        r.excluded
          ? { ...r.ev, question: r.q.text, evaluation: filledEval, score: null, excludeFromScore: true }
          : { ...r.ev, question: r.q.text, evaluation: filledEval },
      );
      return;
    }
    // Preset / general questions skipped mid-interview still show; AI questions when asked or answered earlier.
    if (!(r.excluded ? i <= lastReached : (r.asked || !!r.early))) return;
    out.push({
      question: r.q.text,
      score: null,
      ...(r.excluded ? { excludeFromScore: true } : {}),
      evaluation: r.early ? `Answered earlier in conversation: "${r.early.snippet}"` : "",
      highlights: [],
      improvements: [],
    });
  });
  const extra = evals.filter((_, i) => !used.has(i));
  return [...out, ...applyQuestionScoreExclusions(extra, args.excludedTexts)];
}
