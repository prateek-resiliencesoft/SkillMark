/**
 * Pure rules for the "you left your interview" WhatsApp follow-up
 * (`interview_incomplete_reminder`). No server imports so they can be unit-tested.
 *
 * The automatic follow-up is DELAYED: abandoning a session only records a pending
 * follow-up; the sweeper sends it once due, and only if the candidate has not come
 * back (newer attempt / activity), completed, had the link revoked or expired, or
 * had auto follow-up switched off in the meantime.
 */

export const DEFAULT_LEFT_FOLLOWUP_DELAY_MINUTES = 30;
/** Upper bound so a typo can't push the follow-up past the invite's lifetime. */
export const MAX_LEFT_FOLLOWUP_DELAY_MINUTES = 7 * 24 * 60;
/** Activity this soon after scheduling is just the abandon's own trailing writes. */
export const FOLLOWUP_ACTIVITY_TOLERANCE_MS = 5_000;

/** Delay before the automatic follow-up is sent (env LEFT_FOLLOWUP_DELAY_MINUTES, default 30). */
export function leftFollowupDelayMs(raw: string | number | null | undefined = process.env.LEFT_FOLLOWUP_DELAY_MINUTES): number {
  const n = typeof raw === "number" ? raw : raw == null || String(raw).trim() === "" ? NaN : Number(raw);
  const minutes = Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_LEFT_FOLLOWUP_DELAY_MINUTES) : DEFAULT_LEFT_FOLLOWUP_DELAY_MINUTES;
  return Math.round(minutes * 60_000);
}

export type FollowupSkipReason =
  | "completed"
  | "in_progress"
  | "newer_session"
  | "superseded"
  | "not_left"
  | "session_missing"
  | "recent_activity"
  | "link_expired"
  | "token_changed"
  | "auto_off"
  | "already_sent";

export type FollowupSessionLite = {
  id: string;
  status?: string | null;
  supersededAt?: string | null;
  lastHeartbeatAt?: string | null;
  lastActivityAt?: string | null;
};

export type FollowupRefusal = { reason: FollowupSkipReason; message: string };

/**
 * Whether a follow-up about `session` makes sense given the candidate's LATEST session.
 * Shared by manual sends (the message is shown to the recruiter) and the delayed send.
 */
export function followupSessionRefusal(input: {
  session: { id: string; status?: string | null } | null | undefined;
  latest: { id: string; status?: string | null } | null | undefined;
}): FollowupRefusal | null {
  const { session, latest } = input;
  if (!session) return { reason: "session_missing", message: "Session not found." };
  if (latest && latest.id !== session.id) {
    if (latest.status === "COMPLETED") {
      return { reason: "completed", message: "This candidate has already completed the interview, so no follow-up is needed." };
    }
    return { reason: "newer_session", message: "The candidate has started a newer attempt, so no follow-up is needed." };
  }
  if (session.status === "COMPLETED") {
    return { reason: "completed", message: "This candidate has already completed the interview, so no follow-up is needed." };
  }
  if (session.status === "IN_PROGRESS") {
    return { reason: "in_progress", message: "This candidate is in the interview right now, so no follow-up is needed." };
  }
  if (session.status !== "ABANDONED") {
    return { reason: "not_left", message: "This candidate has not left the interview." };
  }
  return null;
}

export type DueFollowupInput = {
  nowMs: number;
  delayMs: number;
  dueAt: string | null | undefined;
  dueToken: string | null | undefined;
  candidate: { inviteToken?: string | null; expiresAt?: string | null; followupSentToken?: string | null };
  revokedTokens?: readonly string[] | null;
  /** The abandoned session that scheduled the follow-up. */
  dueSession: FollowupSessionLite | null | undefined;
  /** The candidate's newest session by creation time. */
  latest: { id: string; status?: string | null } | null | undefined;
  /** interviews.autoLeftFollowup now; null = interview missing. */
  autoLeftFollowup: boolean | null | undefined;
};

export type DueDecision = { action: "send" } | { action: "skip"; reason: FollowupSkipReason; message: string };

const ms = (v: string | null | undefined): number => (v ? Date.parse(v) : NaN);

/** Re-check everything right before the delayed follow-up goes out. */
export function decideDueFollowup(i: DueFollowupInput): DueDecision {
  const skip = (reason: FollowupSkipReason, message: string): DueDecision => ({ action: "skip", reason, message });
  const token = i.candidate.inviteToken ?? null;

  if (i.autoLeftFollowup !== true) return skip("auto_off", "Auto follow-up is off for this interview.");
  if (!token || !i.dueToken || token !== i.dueToken || i.revokedTokens?.includes(i.dueToken)) {
    return skip("token_changed", "The invite link was replaced or revoked.");
  }
  if (i.candidate.followupSentToken === token) return skip("already_sent", "A follow-up was already sent for this link.");

  const refusal = followupSessionRefusal({ session: i.dueSession, latest: i.latest });
  if (refusal) return skip(refusal.reason, refusal.message);
  const s = i.dueSession as FollowupSessionLite;
  if (s.supersededAt) return skip("superseded", "The candidate reopened the link (newer attempt).");

  // Activity after the abandon was scheduled means the candidate is still around.
  const scheduledMs = ms(i.dueAt) - i.delayMs;
  const lastSeen = Math.max(...[ms(s.lastHeartbeatAt), ms(s.lastActivityAt)].filter((v) => Number.isFinite(v)), -Infinity);
  if (Number.isFinite(scheduledMs) && lastSeen > scheduledMs + FOLLOWUP_ACTIVITY_TOLERANCE_MS) {
    return skip("recent_activity", "The candidate was active again after leaving.");
  }

  const exp = ms(i.candidate.expiresAt);
  if (Number.isFinite(exp) && exp <= i.nowMs) return skip("link_expired", "The invite link has expired.");
  return { action: "send" };
}

export type FollowupExpiryDecision =
  | { action: "use"; expiresAt: string }
  | { action: "set"; expiresAt: string }
  | { action: "refuse"; message: string };

/**
 * Which deadline the "interview incomplete — resume" follow-up may promise.
 *  - future expiresAt → use it as is
 *  - no / unreadable expiresAt → set one (now + extendMs): adding a deadline never widens access
 *  - past expiresAt → refuse. The follow-up must not silently revive an expired link; the
 *    recruiter sees why (followupError) and can extend the expiry or "Send new link" on purpose.
 */
export function followupExpiryDecision(
  expiresAt: string | null | undefined,
  nowMs: number,
  extendMs: number,
  formatExpiry: (iso: string) => string = (iso) => iso,
): FollowupExpiryDecision {
  const ms = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!expiresAt || !Number.isFinite(ms)) {
    return { action: "set", expiresAt: new Date(nowMs + extendMs).toISOString() };
  }
  if (ms > nowMs) return { action: "use", expiresAt };
  return {
    action: "refuse",
    message: `The interview link expired on ${formatExpiry(expiresAt)}. Follow-up not sent: extend the link expiry or use "Send new link" first.`,
  };
}
