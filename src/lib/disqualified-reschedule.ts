/**
 * Admin "Reschedule" for a DISQUALIFIED interview (pure, unit-tested).
 * Only org OWNER / ADMIN may use it (same rule as the other admin-only screens:
 * `currentOrg.role === "OWNER" || currentOrg.role === "ADMIN"`).
 */

export function isOrgAdminRole(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "ADMIN";
}

export interface DisqualifiedTarget {
  status: string | null | undefined;
  supersededAt?: string | null;
  /** The candidate's current session (`candidates.sessionId`). */
  candidateSessionId?: string | null;
  sessionId: string;
  hasCandidate: boolean;
}

export type DisqualifiedEligibility =
  | { ok: true }
  | { ok: false; reason: "not_disqualified" | "superseded" | "no_candidate" | "newer_attempt" };

export function disqualifiedRescheduleEligibility(t: DisqualifiedTarget): DisqualifiedEligibility {
  if (!t.hasCandidate) return { ok: false, reason: "no_candidate" };
  if (t.status !== "DISQUALIFIED") return { ok: false, reason: "not_disqualified" };
  if (t.supersededAt) return { ok: false, reason: "superseded" };
  // The candidate already moved on to another attempt (e.g. rescheduled before).
  if (t.candidateSessionId && t.candidateSessionId !== t.sessionId) return { ok: false, reason: "newer_attempt" };
  return { ok: true };
}

export function disqualifiedRescheduleBlockMessage(reason: Exclude<DisqualifiedEligibility, { ok: true }>["reason"]): string {
  switch (reason) {
    case "not_disqualified":
      return "Only disqualified interviews can be rescheduled here.";
    case "superseded":
    case "newer_attempt":
      return "This interview was already rescheduled. Use the candidate's current link.";
    case "no_candidate":
      return "This session has no candidate invite, so it cannot be rescheduled.";
  }
}

/** Candidate fields for the fresh attempt: new token, old token revoked, session detached. */
export function buildRescheduledCandidatePatch(c: {
  inviteToken: string | null;
  revokedInviteTokens?: string[] | null;
}, newToken: string, expiresAt: string | null, now = new Date().toISOString()) {
  const revoked = Array.isArray(c.revokedInviteTokens) ? [...c.revokedInviteTokens] : [];
  if (c.inviteToken && !revoked.includes(c.inviteToken)) revoked.push(c.inviteToken);
  return {
    inviteToken: newToken,
    revokedInviteTokens: revoked,
    sessionId: null,
    scheduledAt: null,
    expiresAt,
    // A decision made on the disqualified attempt must not carry over to the retake.
    decisionStatus: "none",
    updatedAt: now,
  };
}
