/**
 * Which Round 2 action the session details screen offers (pure, unit-tested).
 *
 * - "create":     approved, no Round 2 yet (a leftover unsent draft counts as none) and the
 *                 user may manage Round 2 → open the existing Create Round 2 planner.
 * - "reschedule": approved, latest Round 2 was cancelled or a no-show → the existing
 *                 Reschedule flow (new attempt) instead of a duplicate round.
 * - "open":       a Round 2 exists → link to it.
 * - null:         nothing (not approved, still loading, or no permission to create).
 */
export type RoundTwoCta = "create" | "reschedule" | "open" | null;

export interface RoundTwoCtaInput {
  /** Round 1 approved (this session's review or the candidate's decision). */
  approved: boolean;
  /** Newest Round 2 for the candidate, or null when none. */
  latest: { status: string } | null;
  /** May create/schedule Round 2 (project MEMBER+). Undefined while loading → no create button. */
  canManage: boolean | undefined;
  /** Session is linked to a candidate record (Round 2 needs one). */
  hasCandidate: boolean;
}

const RETRY_STATUSES = new Set(["cancelled", "no_show"]);

export function roundTwoCta({ approved, latest, canManage, hasCandidate }: RoundTwoCtaInput): RoundTwoCta {
  if (!approved || !hasCandidate) return null;
  if (!latest || latest.status === "draft") return canManage ? "create" : null;
  if (RETRY_STATUSES.has(latest.status)) return canManage ? "reschedule" : "open";
  return "open";
}
