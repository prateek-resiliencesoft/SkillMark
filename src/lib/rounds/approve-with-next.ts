import { canAddNextRound, type RoundSummary } from "@/lib/rounds/model";

/**
 * "Approve & create Round 2" (createDraft with approveRound1): may this call approve Round 1?
 * Yes when Round 1 has no decision and approving it makes room for Round 2 — either the first
 * Round 2, or replacing a cancelled / no-show Round 2 (a cancelled Round 2 does not lock
 * Round 1, so the recruiter can still approve). Later rounds (3+) never approve Round 1 here.
 */
export function approveRound1WithNextRound(approveRound1: boolean | undefined, timeline: RoundSummary[]): boolean {
  if (!approveRound1) return false;
  const round1 = timeline.find((r) => r.roundNumber === 1);
  if (!round1 || round1.decision !== "none") return false;
  const gate = canAddNextRound(timeline.map((r) => (r.roundNumber === 1 ? { ...r, decision: "approved" as const } : r)));
  return gate.ok && gate.roundNumber === 2;
}
