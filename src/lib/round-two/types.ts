/** Round 2 live interview: shared (client + server) types and pure helpers. */
import type { CodeEvaluation } from "@/lib/round-two/boards";
import type { PriorRoundContext } from "@/lib/rounds/prior-context";

export const ROUND_TWO_STATUSES = ["draft", "scheduled", "live", "ended", "cancelled", "no_show"] as const;
export type RoundTwoStatus = (typeof ROUND_TWO_STATUSES)[number];

export const ROUND_TWO_REPORT_STATUSES = ["none", "pending", "generating", "ready", "failed"] as const;
export type RoundTwoReportStatus = (typeof ROUND_TWO_REPORT_STATUSES)[number];

export const PANEL_ROLES = ["host", "interviewer", "observer"] as const;
export type PanelRole = (typeof PANEL_ROLES)[number];

export const RECOMMENDATIONS = ["strong_no", "no", "lean_no", "lean_yes", "yes", "strong_yes"] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];

export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  strong_no: "Strong no",
  no: "No",
  lean_no: "Lean no",
  lean_yes: "Lean yes",
  yes: "Yes",
  strong_yes: "Strong yes",
};

export const QUESTION_CATEGORIES = ["technical", "behavioral", "probe_round1", "cv_claim", "culture", "other"] as const;
export type QuestionCategory = (typeof QUESTION_CATEGORIES)[number];

export interface QuestionPlanItem {
  id: string;
  text: string;
  category: QuestionCategory;
  /** Why this question is worth asking (e.g. weak round 1 answer). */
  rationale?: string;
  followUps?: string[];
  /** Suggested time budget in minutes. */
  minutes?: number;
}

export interface Round1Claim {
  claim: string;
  /** Short quote from round 1 backing the claim. */
  evidence?: string;
}

export interface Round1Context {
  interviewTitle?: string;
  objective?: string;
  overallScore?: number | null;
  summary?: string;
  strengths?: string[];
  weaknesses?: string[];
  claims?: Round1Claim[];
  /** Candidate answers from round 1, trimmed; used for style comparison. */
  candidateAnswers?: string[];
  skills?: string[];
  resumeMarkdown?: string;
  /** Verbatim CV claims (grounded extraction), cached after the first plan run. */
  cvClaims?: GroundedClaim[];
  /** Summaries of rounds 2..N-1 (next rounds feature), so every later round sees them. */
  priorRounds?: PriorRoundContext[];
}

/** A claim copied verbatim from a source, with offsets into it. */
export interface GroundedClaim {
  class: string;
  text: string;
  attributes?: Record<string, string>;
  start?: number;
  end?: number;
}

export const SUGGESTION_TYPES = ["follow_up", "cross_check", "new_topic", "clarify"] as const;
export type SuggestionType = (typeof SUGGESTION_TYPES)[number];

export interface CopilotSuggestion {
  type: SuggestionType;
  question: string;
  reason: string;
  /** Plan item this relates to, if any. */
  planId?: string;
}

/** Live check of the latest interviewer question vs the candidate's answer. */
export interface AnswerCheck {
  /** Last question the interviewer asked (paraphrase OK if noisy). */
  question: string;
  /** Short summary of what the candidate replied. */
  answerSummary: string;
  /** Concrete points the candidate covered well. */
  keyPoints: string[];
  /** Important points still missing for a strong answer. */
  gaps: string[];
}

export const FLAG_KINDS = ["contradiction", "vague", "possible_assistance", "red_flag", "strength"] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export interface CopilotFlag {
  kind: FlagKind;
  detail: string;
  /** Quote from this round. */
  quote?: string;
  /** Matching round 1 claim / quote for contradictions. */
  round1Quote?: string;
  /** Quote found in the live transcript (false: model quote could not be located). */
  verified?: boolean;
}

export interface CopilotResult {
  /** Direct reply to a panelist's question (only on "ask" runs). */
  answer?: string;
  suggestions: CopilotSuggestion[];
  coveredQuestionIds: string[];
  liveSummary: string;
  flags: CopilotFlag[];
  /** Latest Q↔answer check for the panel (null when nothing to check yet). */
  answerCheck?: AnswerCheck | null;
}

export interface StyleMetrics {
  words: number;
  answers: number;
  avgWordsPerAnswer: number;
  /** Words per minute while speaking (only when timings are available). */
  wordsPerMinute: number | null;
  fillerRatio: number;
  /** Distinct words / total words. */
  lexicalDiversity: number;
}

export interface TranscriptSegment {
  speakerRole: "candidate" | "interviewer";
  text: string;
  startMs?: number;
  endMs?: number;
}

export type QuestionSource = "generated" | "unplanned";
export type QaQuestionType = "technical" | "hr" | "behavioral" | "follow_up";
export type QaAnswerStatus = "answered" | "partial" | "unanswered";
export type QaConfidence = "high" | "medium" | "low";

export interface RoundTwoReportQuestion {
  id?: string;
  question: string;
  answerSummary: string;
  score: number;
  evidence?: string;
  evidenceVerified?: boolean;
  /** Round 1 parity (per-question highlights / improvements). */
  highlights?: string[];
  improvements?: string[];
  /** Actual Q&A intelligence fields. */
  askedBy?: string;
  questionType?: QaQuestionType;
  source?: QuestionSource;
  linkedPlanId?: string | null;
  answerStatus?: QaAnswerStatus;
  confidence?: QaConfidence;
  speakerUncertain?: boolean;
  candidateAnswer?: string;
  excluded?: boolean;
}

export interface PlannedQuestionTrack {
  planId: string;
  text: string;
  status: "asked" | "asked_differently" | "not_asked";
  matchedQuestionId?: string | null;
}

export interface QaOverview {
  totalActual: number;
  answered: number;
  partial: number;
  unanswered: number;
  plannedAsked: number;
  plannedTotal: number;
}

export interface RoundTwoReport {
  summary: string;
  recommendation: Recommendation;
  confidence: number;
  overallScore: number;
  strengths: string[];
  concerns: string[];
  questions: RoundTwoReportQuestion[];
  plannedQuestionTracking?: PlannedQuestionTrack[];
  qaOverview?: QaOverview;
  round1Comparison: {
    consistency: "consistent" | "mixed" | "inconsistent" | "unknown";
    notes: string[];
    contradictions: { round1: string; round2: string }[];
  };
  style: { round1: StyleMetrics | null; round2: StyleMetrics | null; notes: string[] };
  panel: {
    name: string;
    recommendation: Recommendation | null;
    comments: string;
    overallRating?: number | null;
    strengths?: string;
    concerns?: string;
    /** Rubric marks 1-5 (ROUND2_RUBRIC). */
    scores?: Record<string, number>;
    /** Interviewer note per rubric criterion. */
    criterionNotes?: Record<string, string>;
  }[];
  /** Last live AI rubric suggestion (1-5) at report time, shown beside the panel's marks. */
  liveRubric?: (LiveScoring & { at?: string }) | null;
  /** Manager overrides of AI rubric marks (1–5). Cleared when the report is regenerated. */
  aiRubricOverrides?: Record<string, number>;
  /** Quotes in the report checked against the transcript. */
  evidenceCheck?: { verified: number; unverified: number };
  /** Code written in the shared editor, reviewed like round 1's coding answers. */
  codeEvaluations?: CodeEvaluation[];
  /** Per-skill scores (the round 1 interview's assessment criteria, else the default competencies). */
  criteriaEvaluations?: { name: string; score: number; reasoning: string }[];
  /** Whiteboard tasks: what the drawing shows (from its text labels), scored only with enough evidence. */
  whiteboardEvaluations?: { taskId: string; label: string; observation: string; score: number | null }[];
  themes?: string[];
  sentiment?: { overall: "positive" | "neutral" | "negative"; details: string };
  keyInsights?: string[];
  /** Verbatim candidate quotes (unverifiable ones are dropped). */
  notableQuotes?: string[];
  toneAnalysis?: { overall: "confident" | "neutral" | "hesitant"; details: string };
  /** Averages of the model's per-question / per-skill / per-coding scores (computed, not generated). */
  scoreBreakdown?: { questions: number | null; criteria: number | null; coding: number | null };
  /** What the report was built from (transcript source, tasks, media). */
  basis?: RoundTwoReportBasis;
  /** Integrity / proctoring notes, computed from flags, snapshots, tasks and the recording. */
  integrity?: { notes: string[]; snapshotCount: number };
  /** No transcript, tasks, notes or scorecards: nothing could be evaluated (score / recommendation are placeholders). */
  insufficientEvidence?: boolean;
  generatedAt: string;
}

export interface RoundTwoReportBasis {
  transcript: "recording" | "live" | "none";
  transcriptLines: number;
  candidateWords: number;
  tasksGiven: number;
  tasksSubmitted: number;
  whiteboardTasks: number;
  hasRecording: boolean;
  /** Plain-language limits, e.g. "No transcript was captured; this report rests on the tasks and panel notes." */
  notes: string[];
}

/* ------------------------------------------------------------------ */
/*  LiveKit identities                                                 */
/* ------------------------------------------------------------------ */

export const CANDIDATE_IDENTITY_PREFIX = "cand:";
export const USER_IDENTITY_PREFIX = "user:";
export const AGENT_IDENTITY_PREFIX = "agent:";

export const candidateIdentity = (roundTwoId: string) => `${CANDIDATE_IDENTITY_PREFIX}${roundTwoId}`;
export const userIdentity = (userId: string) => `${USER_IDENTITY_PREFIX}${userId}`;
export const agentIdentity = (roundTwoId: string) => `${AGENT_IDENTITY_PREFIX}${roundTwoId}`;

export function speakerRoleForIdentity(identity: string): "candidate" | "interviewer" | null {
  if (identity.startsWith(CANDIDATE_IDENTITY_PREFIX)) return "candidate";
  if (identity.startsWith(USER_IDENTITY_PREFIX)) return "interviewer";
  return null;
}

/** Data-channel topics the app publishes in the live room. */
export const DATA_TOPICS = {
  transcript: "r2.transcript",
  copilot: "r2.copilot",
  chat: "r2.chat",
  admit: "r2.admit",
  /** Server → everyone: which boards are open + the coding task (set by host/interviewers via tRPC). */
  board: "r2.board",
  /** Candidate → panel: debounced coding/whiteboard snapshot (the candidate is the only writer). */
  boardState: "r2.board.state",
  /** Server → candidate: a panelist asks the candidate to share their screen. */
  shareRequest: "r2.share",
} as const;

/* ------------------------------------------------------------------ */
/*  Style metrics                                                      */
/* ------------------------------------------------------------------ */

const FILLERS = new Set(["um", "uh", "erm", "hmm", "like", "basically", "actually", "literally", "so", "yeah"]);
const FILLER_PHRASES = ["you know", "i mean", "kind of", "sort of"];

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Speaking-style signals from candidate answers. Signals, not verdicts. */
export function computeStyleMetrics(answers: (string | TranscriptSegment)[]): StyleMetrics | null {
  const segs = answers
    .map((a) => (typeof a === "string" ? { text: a } : a))
    .filter((a) => a.text.trim().length > 0) as { text: string; startMs?: number; endMs?: number }[];
  if (segs.length === 0) return null;
  let total = 0;
  let fillers = 0;
  let spokenMs = 0;
  let timedWords = 0;
  const distinct = new Set<string>();
  for (const s of segs) {
    const w = words(s.text);
    total += w.length;
    for (const t of w) {
      distinct.add(t);
      if (FILLERS.has(t)) fillers++;
    }
    const lower = ` ${s.text.toLowerCase()} `;
    for (const p of FILLER_PHRASES) fillers += lower.split(` ${p} `).length - 1;
    if (typeof s.startMs === "number" && typeof s.endMs === "number" && s.endMs > s.startMs) {
      spokenMs += s.endMs - s.startMs;
      timedWords += w.length;
    }
  }
  if (total === 0) return null;
  const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  return {
    words: total,
    answers: segs.length,
    avgWordsPerAnswer: round(total / segs.length, 1),
    wordsPerMinute: spokenMs >= 5_000 ? Math.round(timedWords / (spokenMs / 60_000)) : null,
    fillerRatio: round(fillers / total, 3),
    lexicalDiversity: round(distinct.size / total, 3),
  };
}

/** Human-readable differences between two style profiles (only notable gaps). */
export function compareStyle(a: StyleMetrics | null, b: StyleMetrics | null): string[] {
  if (!a || !b) return [];
  const notes: string[] = [];
  const pct = (x: number, y: number) => (y === 0 ? 0 : (x - y) / y);
  const len = pct(b.avgWordsPerAnswer, a.avgWordsPerAnswer);
  if (Math.abs(len) >= 0.5) {
    notes.push(`Answers are ${len > 0 ? "much longer" : "much shorter"} than round 1 (${a.avgWordsPerAnswer} vs ${b.avgWordsPerAnswer} words per answer).`);
  }
  if (Math.abs(b.fillerRatio - a.fillerRatio) >= 0.03) {
    notes.push(`Filler-word rate changed from ${(a.fillerRatio * 100).toFixed(1)}% to ${(b.fillerRatio * 100).toFixed(1)}%.`);
  }
  if (Math.abs(b.lexicalDiversity - a.lexicalDiversity) >= 0.15) {
    notes.push(`Vocabulary variety changed noticeably (${a.lexicalDiversity} vs ${b.lexicalDiversity}).`);
  }
  return notes;
}

/* ------------------------------------------------------------------ */
/*  Live scoring (AI suggestions; never written into a human scorecard) */
/* ------------------------------------------------------------------ */

/** Panel scorecard criteria (1-5). Live AI scoring uses the same list. */
export const ROUND2_RUBRIC = ["Technical depth", "Problem solving", "Communication", "Ownership", "Culture fit"] as const;

export interface LiveCriterionScore {
  criterion: string;
  /** 1-5, or null when there isn't enough evidence yet. */
  score: number | null;
  reason: string;
  /** Candidate quote backing the score. */
  evidence?: string;
  /** Evidence found in the live transcript. */
  verified?: boolean;
}

export interface LiveScoring {
  scores: LiveCriterionScore[];
  recommendation: Recommendation | null;
  /** 0-1: how much of the interview the scores can rest on. */
  confidence: number;
  summary: string;
}

/** AI failure surfaced in the panel instead of failing silently. */
export interface RoundTwoAiError {
  stage: "copilot" | "scoring";
  message: string;
  at: string;
}

/** Live-run failures that the panel should see, in plain words. */
export function describeAiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? "error");
  if (/No LLM provider configured/i.test(msg)) return "No AI provider is configured. Add a key in Settings → AI.";
  if (/quota|rate.?limit|429|exhausted/i.test(msg)) return "All AI keys are out of quota. Keys from one Google project share a limit: add another provider or enable billing in Settings → AI.";
  if (/401|403|api key|unauthori[sz]ed|permission/i.test(msg)) return "The AI provider rejected the API key. Check Settings → AI.";
  if (/abort|timeout|timed out/i.test(msg)) return "The AI took too long to answer. It will retry after the next answer.";
  return msg.length > 200 ? `${msg.slice(0, 200)}…` : msg;
}

/* ------------------------------------------------------------------ */
/*  Parsing helpers for LLM output                                     */
/* ------------------------------------------------------------------ */

function str(v: unknown, max = 2000): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function normalizePlan(raw: unknown, idPrefix = "q"): QuestionPlanItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QuestionPlanItem[] = [];
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    if (!r || typeof r !== "object") return;
    const o = r as Record<string, unknown>;
    const text = str(o.text ?? o.question, 1000);
    if (!text) return;
    let id = str(o.id, 40) || `${idPrefix}${i + 1}`;
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    const minutes = Number(o.minutes);
    out.push({
      id,
      text,
      category: pick(o.category, QUESTION_CATEGORIES, "other"),
      rationale: str(o.rationale, 500) || undefined,
      followUps: Array.isArray(o.followUps)
        ? o.followUps.map((f) => str(f, 500)).filter(Boolean).slice(0, 5)
        : undefined,
      minutes: Number.isFinite(minutes) && minutes > 0 ? Math.min(60, Math.round(minutes)) : undefined,
    });
  });
  return out.slice(0, 40);
}

function normalizeAnswerCheck(raw: unknown): AnswerCheck | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const question = str(r.question, 600);
  const answerSummary = str(r.answerSummary, 800);
  if (!question && !answerSummary) return null;
  const list = (v: unknown, max: number) =>
    Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, max) : [];
  return {
    question: question || "(last interviewer question)",
    answerSummary: answerSummary || "(no candidate answer yet)",
    keyPoints: list(r.keyPoints, 8),
    gaps: list(r.gaps, 8),
  };
}

export function normalizeCopilot(raw: unknown, planIds: string[]): CopilotResult {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = new Set(planIds);
  const suggestions = Array.isArray(o.suggestions)
    ? o.suggestions
        .map((s) => {
          const r = (s ?? {}) as Record<string, unknown>;
          const question = str(r.question, 600);
          if (!question) return null;
          const planId = str(r.planId, 40);
          return {
            type: pick(r.type, SUGGESTION_TYPES, "follow_up"),
            question,
            reason: str(r.reason, 400),
            planId: ids.has(planId) ? planId : undefined,
          } satisfies CopilotSuggestion;
        })
        .filter((s): s is NonNullable<typeof s> => s !== null)
        .slice(0, 6)
    : [];
  const flags = Array.isArray(o.flags)
    ? o.flags
        .map((f) => {
          const r = (f ?? {}) as Record<string, unknown>;
          const detail = str(r.detail, 500);
          if (!detail) return null;
          return {
            kind: pick(r.kind, FLAG_KINDS, "vague"),
            detail,
            quote: str(r.quote, 400) || undefined,
            round1Quote: str(r.round1Quote, 400) || undefined,
          } satisfies CopilotFlag;
        })
        .filter((f): f is NonNullable<typeof f> => f !== null)
        .slice(0, 6)
    : [];
  const covered = Array.isArray(o.coveredQuestionIds)
    ? o.coveredQuestionIds.map((x) => str(x, 40)).filter((x) => ids.has(x))
    : [];
  return {
    ...(str(o.answer, 4000) && { answer: str(o.answer, 4000) }),
    suggestions,
    flags,
    coveredQuestionIds: covered,
    liveSummary: str(o.liveSummary, 4000),
    answerCheck: normalizeAnswerCheck(o.answerCheck),
  };
}

export function normalizeLiveScoring(raw: unknown): LiveScoring {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const byName = new Map<string, Record<string, unknown>>();
  if (Array.isArray(o.scores)) {
    for (const x of o.scores) {
      const r = (x ?? {}) as Record<string, unknown>;
      const name = str(r.criterion, 80).toLowerCase();
      if (name) byName.set(name, r);
    }
  }
  const scores = ROUND2_RUBRIC.map((criterion) => {
    const r = byName.get(criterion.toLowerCase()) ?? {};
    const n = Number(r.score);
    const score = r.score == null || !Number.isFinite(n) ? null : Math.min(5, Math.max(1, Math.round(n)));
    return {
      criterion,
      score,
      reason: str(r.reason, 300),
      evidence: str(r.evidence, 300) || undefined,
    } satisfies LiveCriterionScore;
  });
  const conf = Number(o.confidence);
  return {
    scores,
    recommendation: typeof o.recommendation === "string" && (RECOMMENDATIONS as readonly string[]).includes(o.recommendation)
      ? (o.recommendation as Recommendation)
      : null,
    confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0,
    summary: str(o.summary, 600),
  };
}

const DEDUPE_STOP = new Set(["the", "a", "an", "and", "or", "to", "of", "in", "on", "for", "you", "your", "me", "can", "could", "would", "please", "tell", "about", "how", "did", "do", "does", "is", "was", "were", "what", "that", "this", "with", "it", "i", "we", "so", "then", "have", "has", "had", "be"]);

function questionTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !DEDUPE_STOP.has(w)),
  );
}

/** Two questions are "the same" when most of their content words overlap. */
export function similarQuestions(a: string, b: string): boolean {
  const ta = questionTokens(a);
  const tb = questionTokens(b);
  if (ta.size === 0 || tb.size === 0) return false;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared / Math.min(ta.size, tb.size) >= 0.7 && shared >= 2;
}

/**
 * Drop suggestions that repeat an earlier suggestion, a question the panel has
 * already asked, or each other, so the copilot never offers the same question
 * again and again. Order (best first) is kept.
 */
export function dedupeSuggestions(
  suggestions: CopilotSuggestion[],
  alreadySuggested: string[],
  alreadyAsked: string[] = [],
): CopilotSuggestion[] {
  const seen = [...alreadySuggested, ...alreadyAsked].filter(Boolean);
  const out: CopilotSuggestion[] = [];
  for (const s of suggestions) {
    if (seen.some((q) => similarQuestions(q, s.question))) continue;
    seen.push(s.question);
    out.push(s);
  }
  return out;
}
