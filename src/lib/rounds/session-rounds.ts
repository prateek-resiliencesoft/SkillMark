/**
 * Session details: one tab per round (Round 1 … Round N) built from `rounds.timeline`.
 * Pure helpers (client + server safe) so the round switch, labels and next step are testable.
 */
import { canAddNextRound, hasLaterRound, type RoundDecision, type RoundKind, type RoundStatus } from "@/lib/rounds/model";

export const SESSION_ROUND_PARAM = "round";

export type SessionTabTone = "neutral" | "info" | "live" | "success" | "warning" | "danger";

/** The fields of a timeline round the session screen needs. */
export interface SessionRound {
  id: string | null;
  roundNumber: number;
  kind: RoundKind;
  status: RoundStatus;
  decision: RoundDecision | "none";
  score: number | null;
  /** Manual rounds: none | pending | generating | ready | failed. */
  reportStatus?: string | null;
}

export interface SessionRoundTab {
  round: number;
  label: string;
  kind: string;
  status: string;
  tone: SessionTabTone;
  score: string | null;
  /** Something to do on this round now (live, decide, failed report). */
  attention: boolean;
}

const FINISHED: ReadonlySet<RoundStatus> = new Set(["completed", "ended"]);
/** Statuses worth opening by default (a draft or a removed round is not). */
const OPENABLE: ReadonlySet<RoundStatus> = new Set(["invited", "scheduled", "in_progress", "completed", "ended", "expired", "no_show"]);

export const isFinished = (r: Pick<SessionRound, "status">) => FINISHED.has(r.status);

export function sortRounds<T extends { roundNumber: number }>(rounds: readonly T[]): T[] {
  return [...rounds].sort((a, b) => a.roundNumber - b.roundNumber);
}

/** `?round=` value → a round number (any positive integer), else null. */
export function parseSessionRoundParam(value: string | null | undefined): number | null {
  if (!value || !/^\d{1,3}$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 ? n : null;
}

export function fmtRoundScore(n: number | null | undefined): string | null {
  return typeof n === "number" && Number.isFinite(n) ? n.toFixed(1) : null;
}

const DECISION_LABEL: Record<RoundDecision, { status: string; tone: SessionTabTone }> = {
  approved: { status: "Approved", tone: "success" },
  rejected: { status: "Rejected", tone: "danger" },
  hold: { status: "On hold", tone: "warning" },
};

/** Round 1 status comes from its session (COMPLETED, IN_PROGRESS, ABANDONED, DISQUALIFIED, NOT_STARTED). */
function round1Status(sessionStatus: string | null | undefined): { status: string; tone: SessionTabTone; live: boolean } {
  switch (String(sessionStatus ?? "NOT_STARTED").toUpperCase()) {
    case "COMPLETED":
      return { status: "Completed", tone: "neutral", live: false };
    case "IN_PROGRESS":
      return { status: "In progress", tone: "info", live: true };
    case "ABANDONED":
      return { status: "Left early", tone: "warning", live: false };
    case "DISQUALIFIED":
      return { status: "Disqualified", tone: "danger", live: false };
    default:
      return { status: "Not started", tone: "neutral", live: false };
  }
}

/** Short status text for a round 2+ (what is happening, before any decision). */
export function nextRoundStatusText(r: SessionRound): { status: string; tone: SessionTabTone } {
  switch (r.status) {
    case "draft":
      return { status: "Draft", tone: "neutral" };
    case "invited":
      return { status: "Invited", tone: "info" };
    case "scheduled":
      return { status: "Scheduled", tone: "info" };
    case "in_progress":
      return r.kind === "manual" ? { status: "Live now", tone: "live" } : { status: "In progress", tone: "info" };
    case "expired":
      return { status: "Link expired", tone: "warning" };
    case "no_show":
      return { status: "No-show", tone: "warning" };
    case "cancelled":
      return { status: r.kind === "ai" ? "Left early" : "Removed", tone: "neutral" };
    case "completed":
    case "ended":
      if (r.kind === "manual" && r.reportStatus === "failed") return { status: "Report failed", tone: "danger" };
      if (r.kind === "manual" && (r.reportStatus === "pending" || r.reportStatus === "generating")) return { status: "Report pending", tone: "warning" };
      return { status: r.kind === "manual" ? "Report ready" : "Completed", tone: "neutral" };
    default:
      return { status: String(r.status), tone: "neutral" };
  }
}

/** One tab per round, ascending. Round 1 always exists. */
export function buildSessionRoundTabs(rounds: readonly SessionRound[], round1SessionStatus: string | null | undefined): SessionRoundTab[] {
  const sorted = sortRounds(rounds);
  const list = sorted.length && sorted[0].roundNumber === 1 ? sorted : [{ id: null, roundNumber: 1, kind: "ai" as const, status: "invited" as const, decision: "none" as const, score: null }, ...sorted];
  return list.map((r) => {
    const later = hasLaterRound(list, r.roundNumber);
    const base = r.roundNumber === 1 ? round1Status(round1SessionStatus) : { ...nextRoundStatusText(r), live: r.status === "in_progress" };
    const decided = r.decision !== "none" ? DECISION_LABEL[r.decision] : null;
    const finished = r.roundNumber === 1 ? String(round1SessionStatus ?? "").toUpperCase() === "COMPLETED" : isFinished(r);
    return {
      round: r.roundNumber,
      label: `Round ${r.roundNumber}`,
      kind: r.roundNumber === 1 ? "AI voice" : r.kind === "ai" ? "AI" : "Live panel",
      status: decided && (finished || r.roundNumber === 1) ? decided.status : base.status,
      tone: decided && (finished || r.roundNumber === 1) ? decided.tone : base.tone,
      score: finished ? fmtRoundScore(r.score) : null,
      attention: base.live || base.tone === "danger" || (finished && r.decision === "none" && !later),
    };
  });
}

/** Round to open without a (valid) `?round=`: the newest round that has started or finished. */
export function defaultSessionRound(rounds: readonly SessionRound[]): number {
  const open = sortRounds(rounds).filter((r) => r.roundNumber >= 2 && OPENABLE.has(r.status));
  return open.length ? open[open.length - 1].roundNumber : 1;
}

/** `?round=` wins when that round exists; otherwise the default (never an empty tab). */
export function resolveSessionRound(param: string | null | undefined, rounds: readonly SessionRound[]): number {
  const wanted = parseSessionRoundParam(param);
  if (wanted === 1) return 1;
  if (wanted && rounds.some((r) => r.roundNumber === wanted)) return wanted;
  return defaultSessionRound(rounds);
}

/** Query string with `round` set (null removes it); other params are kept. Returns "" or "?a=b". */
export function withSessionRoundParam(search: string, round: number | null): string {
  const p = new URLSearchParams(search);
  if (round == null) p.delete(SESSION_ROUND_PARAM);
  else p.set(SESSION_ROUND_PARAM, String(round));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Where the candidate is overall, and the one thing to do next. */
export function sessionNextStep(rounds: readonly SessionRound[], round1SessionStatus: string | null | undefined): string {
  const sorted = sortRounds(rounds);
  const latest = sorted[sorted.length - 1];
  if (!latest) return "Waiting for the candidate to start Round 1";
  const n = latest.roundNumber;
  if (latest.decision === "rejected") return `Rejected after round ${n}`;
  if (latest.decision === "hold") return `Round ${n} is on hold`;
  const gate = canAddNextRound(sorted);
  if (n === 1) {
    const s = String(round1SessionStatus ?? "NOT_STARTED").toUpperCase();
    if (latest.decision === "approved") return gate.ok ? `Add round ${gate.roundNumber}` : gate.reason;
    if (s === "COMPLETED") return "Review Round 1 and approve or reject";
    if (s === "IN_PROGRESS") return "Round 1 is in progress";
    if (s === "ABANDONED") return "Round 1 was left early: follow up if needed";
    if (s === "DISQUALIFIED") return "Disqualified in Round 1";
    return "Waiting for the candidate to start Round 1";
  }
  switch (latest.status) {
    case "draft":
      return `Finish scheduling round ${n}`;
    case "scheduled":
      return `Round ${n} is scheduled`;
    case "invited":
      return `Waiting for the candidate to take round ${n}`;
    case "in_progress":
      return latest.kind === "manual" ? `Round ${n} is live: join the room` : `Round ${n} is in progress`;
    case "expired":
      return `Round ${n}'s link expired: extend or remove it`;
    case "cancelled":
    case "no_show":
      return latest.kind === "manual" ? `Reschedule round ${n}` : `Round ${n} was left early: remove it to try again`;
    default:
      break;
  }
  if (latest.kind === "manual" && latest.reportStatus === "failed") return `Round ${n} report failed: retry it`;
  if (latest.kind === "manual" && (latest.reportStatus === "pending" || latest.reportStatus === "generating")) return `Round ${n} report is being generated`;
  if (latest.decision === "approved") return gate.ok ? `Add round ${gate.roundNumber}` : gate.reason;
  return `Review round ${n} and decide`;
}

/** Keep polling while something is happening or a report is being written. */
export function roundsNeedPolling(rounds: readonly SessionRound[]): boolean {
  return rounds.some(
    (r) =>
      r.status === "in_progress" ||
      r.status === "invited" ||
      r.status === "scheduled" ||
      (r.kind === "manual" && (r.reportStatus === "pending" || r.reportStatus === "generating")),
  );
}
