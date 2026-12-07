import "server-only";
import { toBullets } from "@/lib/report-data";
import {
  deriveAiStatus,
  round1Decision,
  type RoundKind,
  type RoundStatus,
  type RoundSummary,
} from "@/lib/rounds/model";
import type { PriorRoundContext } from "@/lib/rounds/prior-context";
import { normalizePlan, type QuestionPlanItem } from "@/lib/round-two/types";
import { getSessionOverallScore, type SessionScoreInsights } from "@/lib/session-score";
import type { Context } from "../context";

type Db = Context["supabase"];
type Row = Record<string, unknown>;

export interface TimelineRound extends RoundSummary {
  /** `candidate_rounds.id`; null for round 1 (virtual). */
  id: string | null;
  /** Round 1 candidate (chain owner). */
  candidateId: string;
  title: string;
  roundTwoId: string | null;
  aiInterviewId: string | null;
  aiCandidateId: string | null;
  sessionId: string | null;
  aiMode: "fixed" | "dynamic" | null;
  objective: string | null;
  questionPlan: QuestionPlanItem[];
  expiresAt: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  decisionNotifiedAt: string | null;
  createdAt: string | null;
  /** Manual rounds: pending | generating | ready | failed. */
  reportStatus: string | null;
  summary: string;
  strengths: string[];
  concerns: string[];
}

const MANUAL_STATUS: Record<string, RoundStatus> = {
  draft: "draft",
  scheduled: "scheduled",
  live: "in_progress",
  ended: "ended",
  cancelled: "cancelled",
  no_show: "no_show",
};

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function sessionStatusToRound(status: string | null): RoundStatus {
  if (status === "COMPLETED") return "completed";
  if (status === "IN_PROGRESS") return "in_progress";
  if (status === "ABANDONED") return "cancelled";
  return "invited";
}

/** Turn `candidate_rounds` rows into rounds with derived status, score and summary (batched queries). */
async function hydrateRounds(db: Db, rows: Row[], extraSessionIds: string[] = []): Promise<{ rounds: TimelineRound[]; sessionById: Map<string, Row> }> {
  const roundTwoIds = rows.map((r) => r.roundTwoId as string | null).filter((x): x is string => !!x);
  const aiCandidateIds = rows.map((r) => r.aiCandidateId as string | null).filter((x): x is string => !!x);

  const [{ data: r2 }, { data: aiCands }] = await Promise.all([
    roundTwoIds.length
      ? db.from("round_two_interviews").select('id, title, status, "reportStatus", report').in("id", roundTwoIds)
      : Promise.resolve({ data: [] as Row[] }),
    aiCandidateIds.length
      ? db.from("candidates").select('id, "sessionId"').in("id", aiCandidateIds)
      : Promise.resolve({ data: [] as Row[] }),
  ]);
  const r2ById = new Map((r2 ?? []).map((r) => [r.id as string, r as Row]));
  const sessionIdByCand = new Map((aiCands ?? []).map((c) => [c.id as string, ((c as Row).sessionId as string | null) ?? null]));

  const sessionIds = [...extraSessionIds, ...[...sessionIdByCand.values()].filter((x): x is string => !!x)];
  const { data: sessions } = sessionIds.length
    ? await db.from("sessions").select("id, status, summary, insights").in("id", sessionIds)
    : { data: [] as Row[] };
  const sessionById = new Map((sessions ?? []).map((s) => [s.id as string, s as Row]));

  const rounds: TimelineRound[] = rows.map((r) => {
    const kind = r.kind as RoundKind;
    let status: RoundStatus;
    let score: number | null = null;
    let summary = "";
    let strengths: string[] = [];
    let concerns: string[] = [];
    let title = `Round ${r.roundNumber}`;
    let sessionId: string | null = null;

    if (kind === "manual") {
      const row = r2ById.get(r.roundTwoId as string);
      status = r.cancelledAt ? "cancelled" : MANUAL_STATUS[(row?.status as string) ?? "draft"] ?? "draft";
      const rep = (row?.report ?? null) as { overallScore?: number; summary?: string; strengths?: unknown; concerns?: unknown } | null;
      score = typeof rep?.overallScore === "number" ? rep.overallScore : null;
      summary = (rep?.summary ?? "").trim();
      strengths = strs(rep?.strengths).slice(0, 6);
      concerns = strs(rep?.concerns).slice(0, 6);
      title = (row?.title as string | undefined) ?? title;
    } else {
      sessionId = sessionIdByCand.get(r.aiCandidateId as string) ?? null;
      const s = sessionId ? sessionById.get(sessionId) : undefined;
      status = deriveAiStatus({
        cancelledAt: (r.cancelledAt as string | null) ?? null,
        aiCandidateId: (r.aiCandidateId as string | null) ?? null,
        expiresAt: (r.expiresAt as string | null) ?? null,
        sessionStatus: (s?.status as string | null) ?? null,
      });
      score = getSessionOverallScore(s?.insights as SessionScoreInsights);
      summary = ((s?.summary as string | null) ?? "").trim();
      strengths = toBullets(summary, 4);
    }

    return {
      id: r.id as string,
      candidateId: r.candidateId as string,
      roundNumber: r.roundNumber as number,
      kind,
      status,
      decision: ((r.decision as string | null) ?? "none") as TimelineRound["decision"],
      score,
      title,
      roundTwoId: (r.roundTwoId as string | null) ?? null,
      aiInterviewId: (r.aiInterviewId as string | null) ?? null,
      aiCandidateId: (r.aiCandidateId as string | null) ?? null,
      sessionId,
      aiMode: (r.aiMode as TimelineRound["aiMode"]) ?? null,
      objective: (r.objective as string | null) ?? null,
      questionPlan: normalizePlan(r.questionPlan),
      expiresAt: (r.expiresAt as string | null) ?? null,
      decidedAt: (r.decidedAt as string | null) ?? null,
      decisionReason: (r.decisionReason as string | null) ?? null,
      decisionNotifiedAt: (r.decisionNotifiedAt as string | null) ?? null,
      reportStatus: kind === "manual" ? ((r2ById.get(r.roundTwoId as string)?.reportStatus as string | null) ?? null) : null,
      createdAt: (r.createdAt as string | null) ?? null,
      summary,
      strengths,
      concerns,
    };
  });
  return { rounds, sessionById };
}

/** Round 1 (virtual) followed by every next round, ascending by number. */
export async function loadTimeline(db: Db, candidateId: string): Promise<TimelineRound[]> {
  const { data: cand } = await db
    .from("candidates")
    .select('id, "decisionStatus", "sessionId", interview:interviews(title)')
    .eq("id", candidateId)
    .maybeSingle();
  if (!cand) return [];

  const { data: rows } = await db
    .from("candidate_rounds")
    .select("*")
    .eq("candidateId", candidateId)
    .order("roundNumber", { ascending: true });

  const { rounds, sessionById } = await hydrateRounds(db, (rows ?? []) as Row[], cand.sessionId ? [cand.sessionId as string] : []);

  const s1 = cand.sessionId ? sessionById.get(cand.sessionId as string) : undefined;
  const r1Summary = ((s1?.summary as string | null) ?? "").trim();
  const round1: TimelineRound = {
    id: null,
    candidateId,
    roundNumber: 1,
    kind: "ai",
    status: sessionStatusToRound((s1?.status as string | null) ?? null),
    decision: round1Decision(cand.decisionStatus as string | null),
    score: getSessionOverallScore(s1?.insights as SessionScoreInsights),
    title: (cand.interview as unknown as { title?: string } | null)?.title ?? "Round 1",
    roundTwoId: null,
    aiInterviewId: null,
    aiCandidateId: null,
    sessionId: (cand.sessionId as string | null) ?? null,
    aiMode: null,
    objective: null,
    questionPlan: [],
    expiresAt: null,
    decidedAt: null,
    decisionReason: null,
    decisionNotifiedAt: null,
    reportStatus: null,
    createdAt: null,
    summary: r1Summary,
    strengths: toBullets(r1Summary, 4),
    concerns: [],
  };
  return [round1, ...rounds];
}

/** Every next round in a project, newest first (for the Next Rounds page). */
export async function loadProjectRounds(db: Db, projectId: string, limit = 200): Promise<TimelineRound[]> {
  const { data: rows } = await db
    .from("candidate_rounds")
    .select("*")
    .eq("projectId", projectId)
    .order("createdAt", { ascending: false })
    .limit(limit);
  return (await hydrateRounds(db, (rows ?? []) as Row[])).rounds;
}

/** Every next round of several candidates, ascending by number, grouped by candidate (for the Next Rounds list). */
export async function loadRoundsByCandidate(db: Db, candidateIds: string[]): Promise<Map<string, TimelineRound[]>> {
  const out = new Map<string, TimelineRound[]>();
  if (candidateIds.length === 0) return out;
  const { data: rows } = await db
    .from("candidate_rounds")
    .select("*")
    .in("candidateId", candidateIds)
    .order("roundNumber", { ascending: true });
  const { rounds } = await hydrateRounds(db, (rows ?? []) as Row[]);
  for (const r of rounds) out.set(r.candidateId, [...(out.get(r.candidateId) ?? []), r]);
  return out;
}

/** Latest next round per candidate (for the queue). */
export async function loadLatestRounds(db: Db, candidateIds: string[]): Promise<Map<string, TimelineRound>> {
  if (candidateIds.length === 0) return new Map();
  const { data: rows } = await db
    .from("candidate_rounds")
    .select("*")
    .in("candidateId", candidateIds)
    .order("roundNumber", { ascending: false });
  const latestRows: Row[] = [];
  const seen = new Set<string>();
  for (const r of (rows ?? []) as Row[]) {
    if (seen.has(r.candidateId as string)) continue;
    seen.add(r.candidateId as string);
    latestRows.push(r);
  }
  const { rounds } = await hydrateRounds(db, latestRows);
  return new Map(rounds.map((r) => [r.candidateId, r]));
}

/** Finished rounds 2..beforeRound-1, for the AI of round `beforeRound` (Round 1 is covered by buildRound1Context). */
export async function loadPriorRounds(db: Db, candidateId: string, beforeRound: number): Promise<PriorRoundContext[]> {
  const timeline = await loadTimeline(db, candidateId);
  return timeline
    .filter((r) => r.roundNumber >= 2 && r.roundNumber < beforeRound && (r.status === "completed" || r.status === "ended"))
    .map((r) => ({
      roundNumber: r.roundNumber,
      kind: r.kind,
      score: r.score,
      summary: r.summary.slice(0, 1500),
      strengths: r.strengths,
      concerns: r.concerns,
    }));
}
