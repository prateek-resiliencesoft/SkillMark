/** Next rounds: shared (client + server) pure model. Round 1 is virtual; see db/init/59-candidate-rounds.sql. */

export type RoundKind = "ai" | "manual";
export type RoundDecision = "approved" | "rejected" | "hold";
export type RoundStatus =
  | "draft"
  | "invited"
  | "scheduled"
  | "in_progress"
  | "completed"
  | "ended"
  | "cancelled"
  | "expired"
  | "no_show";

export interface RoundSummary {
  roundNumber: number;
  kind: RoundKind;
  status: RoundStatus;
  decision: RoundDecision | "none";
  score: number | null;
}

const ACTIVE: ReadonlySet<RoundStatus> = new Set(["draft", "invited", "scheduled", "in_progress"]);

/** Round 1's decision lives on the candidate. */
export function round1Decision(decisionStatus: string | null | undefined): RoundDecision | "none" {
  return decisionStatus === "approved" || decisionStatus === "rejected" ? decisionStatus : "none";
}

/** AI round status from its invite + session (nothing is stored). */
export function deriveAiStatus(i: {
  cancelledAt: string | null;
  aiCandidateId: string | null;
  expiresAt: string | null;
  sessionStatus: string | null;
  now?: Date;
}): RoundStatus {
  if (i.cancelledAt) return "cancelled";
  if (!i.aiCandidateId) return "draft";
  if (i.sessionStatus === "COMPLETED") return "completed";
  if (i.sessionStatus === "IN_PROGRESS") return "in_progress";
  if (i.sessionStatus === "ABANDONED") return "cancelled";
  const now = i.now ?? new Date();
  if (i.expiresAt && new Date(i.expiresAt).getTime() < now.getTime()) return "expired";
  return "invited";
}

/**
 * Round N+1 only after round N is approved and nothing is active.
 * The round's own state is checked before its decision, so a draft or a live round says so
 * (not "approve it"). A cancelled / no-show manual round is replaced in place (`replaces`).
 */
export function canAddNextRound(
  rounds: RoundSummary[],
): { ok: true; roundNumber: number; replaces?: true } | { ok: false; reason: string } {
  if (rounds.length === 0) return { ok: false, reason: "Candidate has no earlier round." };
  const sorted = [...rounds].sort((a, b) => a.roundNumber - b.roundNumber);
  const latest = sorted[sorted.length - 1];
  const n = latest.roundNumber;
  if (n >= 2) {
    if (latest.kind === "manual" && (latest.status === "cancelled" || latest.status === "no_show")) {
      // Replacing round n still needs round n-1 approved (it may have been reopened since).
      const prev = sorted[sorted.length - 2];
      if (prev && prev.decision !== "approved") {
        return { ok: false, reason: prev.decision === "rejected" ? `Candidate was rejected after round ${prev.roundNumber}.` : `Approve round ${prev.roundNumber} before adding round ${n}.` };
      }
      return { ok: true, roundNumber: n, replaces: true };
    }
    if (latest.status === "draft") return { ok: false, reason: `Round ${n} is still a draft. Finish or remove it first.` };
    // Round 1 may be approved without a finished session (manually added candidates), as before.
    if (ACTIVE.has(latest.status)) return { ok: false, reason: `Round ${n} is still active. Wait for it to finish.` };
    if (latest.status === "expired") return { ok: false, reason: `Round ${n}'s link expired. Extend or remove it first.` };
    if (latest.status === "cancelled" || latest.status === "no_show") {
      return { ok: false, reason: `Round ${n} did not finish. Remove it to try again.` };
    }
  }
  if (latest.decision === "rejected") return { ok: false, reason: `Candidate was rejected after round ${n}.` };
  if (latest.decision === "hold") return { ok: false, reason: `Round ${n} is on hold. Approve it to continue.` };
  if (latest.decision !== "approved") return { ok: false, reason: `Approve round ${n} before adding the next round.` };
  return { ok: true, roundNumber: n + 1 };
}

/** A later round exists, so this round's decision is locked (it is what the later round builds on). */
export function hasLaterRound(rounds: Pick<RoundSummary, "roundNumber" | "status">[], roundNumber: number): boolean {
  // A removed / cancelled round never happened, so it does not lock the round before it.
  return rounds.some((r) => r.roundNumber > roundNumber && r.status !== "cancelled");
}

/** Why a round's decision can't change right now, or null when it can. */
export function decisionLockReason(rounds: Pick<RoundSummary, "roundNumber" | "status">[], roundNumber: number): string | null {
  return hasLaterRound(rounds, roundNumber)
    ? `Round ${roundNumber + 1} already exists, so round ${roundNumber}'s decision is locked. Remove round ${roundNumber + 1} first to change it.`
    : null;
}

export function roundLabel(roundNumber: number, kind: RoundKind): string {
  return `Round ${roundNumber} · ${kind === "ai" ? "AI" : "Manual"}`;
}

/** Changes whenever a round's status, decision or score changes (cache key for the cross-round summary). */
export function roundsSignature(rounds: RoundSummary[]): string {
  return [...rounds]
    .sort((a, b) => a.roundNumber - b.roundNumber)
    .map((r) => `${r.roundNumber}:${r.status}:${r.decision}:${r.score ?? ""}`)
    .join("|");
}

/** Unweighted average of scored rounds, 1 decimal. */
export function combinedScore(rounds: Pick<RoundSummary, "score">[]): number | null {
  const scores = rounds.map((r) => r.score).filter((s): s is number => typeof s === "number");
  if (scores.length === 0) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
}
