import type {
  PlannedQuestionTrack,
  QaAnswerStatus,
  QaConfidence,
  QaOverview,
  QaQuestionType,
  QuestionPlanItem,
  QuestionSource,
  RoundTwoReportQuestion,
} from "./types";

const TYPES: readonly QaQuestionType[] = ["technical", "hr", "behavioral", "follow_up"];
const SOURCES: readonly QuestionSource[] = ["generated", "unplanned"];
const STATUSES: readonly QaAnswerStatus[] = ["answered", "partial", "unanswered"];
const CONFIDENCES: readonly QaConfidence[] = ["high", "medium", "low"];

function num(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

function strings(v: unknown, n: number): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, n) : [];
}

/** Normalize raw extracted or human-edited Q&A items against the question plan. */
export function normalizeActualQuestions(raw: unknown, plan: QuestionPlanItem[]): RoundTwoReportQuestion[] {
  if (!Array.isArray(raw)) return [];
  const planIds = new Set(plan.map((p) => p.id));
  const out: RoundTwoReportQuestion[] = [];
  for (let i = 0; i < raw.length && out.length < 40; i++) {
    const row = raw[i] as Record<string, unknown> | null;
    if (!row || typeof row !== "object") continue;
    const question = typeof row.question === "string" ? row.question.trim() : "";
    if (!question) continue;
    const linkedPlanId =
      typeof row.linkedPlanId === "string" && planIds.has(row.linkedPlanId) ? row.linkedPlanId : null;
    const source: QuestionSource = SOURCES.includes(row.source as QuestionSource)
      ? (row.source as QuestionSource)
      : linkedPlanId
        ? "generated"
        : "unplanned";
    const questionType: QaQuestionType = TYPES.includes(row.questionType as QaQuestionType)
      ? (row.questionType as QaQuestionType)
      : "technical";
    const answerStatus: QaAnswerStatus = STATUSES.includes(row.answerStatus as QaAnswerStatus)
      ? (row.answerStatus as QaAnswerStatus)
      : typeof row.candidateAnswer === "string" && row.candidateAnswer.trim()
        ? "answered"
        : typeof row.answerSummary === "string" && row.answerSummary.trim()
          ? "answered"
          : "unanswered";
    const confidence: QaConfidence = CONFIDENCES.includes(row.confidence as QaConfidence)
      ? (row.confidence as QaConfidence)
      : "medium";
    const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `qa-${i + 1}`;
    const askedBy = typeof row.askedBy === "string" && row.askedBy.trim() ? row.askedBy.trim() : "Panelist";
    const candidateAnswer = typeof row.candidateAnswer === "string" ? row.candidateAnswer.trim() : undefined;

    out.push({
      id,
      question,
      answerSummary: typeof row.answerSummary === "string" ? row.answerSummary.trim() : candidateAnswer ?? "",
      score: answerStatus === "unanswered" ? 0 : num(row.score, 0, 10, 0),
      evidence: typeof row.evidence === "string" ? row.evidence.trim() : undefined,
      evidenceVerified: typeof row.evidenceVerified === "boolean" ? row.evidenceVerified : undefined,
      highlights: strings(row.highlights, 3),
      improvements: strings(row.improvements, 3),
      askedBy,
      questionType,
      source,
      linkedPlanId,
      answerStatus,
      confidence,
      speakerUncertain: row.speakerUncertain === true,
      candidateAnswer,
      excluded: row.excluded === true,
    });
  }
  return out;
}

/** Track whether each AI-generated planned question was asked, reworded, or skipped. */
export function computePlannedTracking(
  plan: QuestionPlanItem[],
  questions: RoundTwoReportQuestion[],
): PlannedQuestionTrack[] {
  const active = questions.filter((q) => !q.excluded);
  return plan.map((p) => {
    const match = active.find((q) => q.linkedPlanId === p.id);
    if (!match) {
      return { planId: p.id, text: p.text, status: "not_asked", matchedQuestionId: null };
    }
    const normPlan = p.text.toLowerCase().replace(/\s+/g, " ").trim();
    const normActual = match.question.toLowerCase().replace(/\s+/g, " ").trim();
    const status = normPlan === normActual ? "asked" : "asked_differently";
    return { planId: p.id, text: p.text, status, matchedQuestionId: match.id ?? null };
  });
}

export function computeQaOverview(
  questions: RoundTwoReportQuestion[],
  plannedTracking: PlannedQuestionTrack[],
): QaOverview {
  const active = questions.filter((q) => !q.excluded);
  return {
    totalActual: active.length,
    answered: active.filter((q) => q.answerStatus !== "partial" && q.answerStatus !== "unanswered").length,
    partial: active.filter((q) => q.answerStatus === "partial").length,
    unanswered: active.filter((q) => q.answerStatus === "unanswered").length,
    plannedAsked: plannedTracking.filter((t) => t.status !== "not_asked").length,
    plannedTotal: plannedTracking.length,
  };
}

/** Merge LLM per-question evaluation onto the verified Actual Q&A list. */
export function mergeQaEvaluation(
  actual: RoundTwoReportQuestion[],
  evaluatedRaw: unknown,
): RoundTwoReportQuestion[] {
  if (!actual.length) {
    return normalizeActualQuestions(evaluatedRaw, []);
  }
  const evalRows = Array.isArray(evaluatedRaw) ? (evaluatedRaw as Record<string, unknown>[]) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of evalRows) {
    if (row && typeof row.id === "string" && row.id.trim()) byId.set(row.id.trim(), row);
  }
  return actual.map((q, idx) => {
    if (q.excluded) return q;
    const ev = (q.id && byId.get(q.id)) || evalRows[idx];
    if (!ev) return q;
    const unanswered = q.answerStatus === "unanswered";
    return {
      ...q,
      answerSummary:
        typeof ev.answerSummary === "string" && ev.answerSummary.trim()
          ? ev.answerSummary.trim()
          : q.answerSummary || q.candidateAnswer || "",
      score: unanswered ? 0 : num(ev.score, 0, 10, q.score),
      evidence: typeof ev.evidence === "string" && ev.evidence.trim() ? ev.evidence.trim() : q.evidence,
      highlights: strings(ev.highlights, 3).length ? strings(ev.highlights, 3) : q.highlights,
      improvements: strings(ev.improvements, 3).length ? strings(ev.improvements, 3) : q.improvements,
    };
  });
}
