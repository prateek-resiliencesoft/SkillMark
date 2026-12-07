/**
 * One-time interview links.
 *
 * Once the candidate passes onboarding the interview "begins" and the open tab
 * must keep sending heartbeats. If the tab closes or the connection drops
 * (heartbeat stops), the session is ended as ABANDONED. Before that (pre-flight:
 * info, photo, mic / screen checks) nothing is ever abandoned: the link just
 * keeps working. An explicit Quit completes the session with endReason QUIT.
 * COMPLETED (incl. quit) / DISQUALIFIED links never reopen. ABANDONED links stay usable: opening them again starts a
 * fresh attempt for the same candidate (the abandoned session is kept, marked
 * superseded). The recruiter's expiresAt deadline still applies.
 */

import { collectDeviceInfo } from "@/lib/device-info";
import { getProctoringMode } from "@/lib/media-stream-store";
import { NEVER_STARTED_END_REASON } from "@/lib/session-report-policy";

/** Client heartbeat cadence. */
/** Shown on the candidate expired / revoked-link page. */
export const EXPIRED_INVITE_MESSAGE =
  "This link has expired. Please contact the Resiliencesoft team for further details.";

export const HEARTBEAT_INTERVAL_MS = 5_000;
/** No heartbeat for this long → the candidate is gone (≈3 missed beats). */
export const HEARTBEAT_GRACE_MS = 20_000;

export type EndReason = "TAB_CLOSED" | "DISCONNECTED";

/** endReason of a COMPLETED session the candidate quit on purpose (End interview button). */
export const QUIT_END_REASON = "QUIT";
export const QUIT_EARLY_LABEL = "Quit early";

/** Value of `reason` that the client sends to the end endpoints for an explicit quit. */
export const QUIT_REQUEST_REASON = "quit";

/** Reviewer tag: candidate ended the interview early on purpose. */
export function isQuitEarly(s: { status?: string | null; endReason?: string | null } | null | undefined): boolean {
  return s?.status === "COMPLETED" && s.endReason === QUIT_END_REASON;
}

/**
 * endReason to store when completing. A quit counts only if the interviewer had
 * not already finished (said goodbye): then it was a normal completion.
 */
export function completionEndReason(requested: unknown, interviewFinished: boolean): "COMPLETED" | "QUIT" {
  return requested === QUIT_REQUEST_REASON && !interviewFinished ? QUIT_END_REASON : "COMPLETED";
}

/** The live interview started (past pre-flight). Only then can a session be abandoned. */
export function isInterviewBegun(s: { interviewBeganAt?: string | null } | null | undefined): boolean {
  return !!s?.interviewBeganAt;
}

/**
 * Whether leave / heartbeat loss / sweep may mark this session ABANDONED: only a
 * live interview that has begun. Pre-flight (setup screens) stays pending.
 */
export function canAbandon(s: { status?: string | null; interviewBeganAt?: string | null } | null | undefined): boolean {
  return s?.status === "IN_PROGRESS" && isInterviewBegun(s);
}

export type LinkSessionState = {
  status: string;
  interviewBeganAt?: string | null;
  lastHeartbeatAt?: string | null;
  lastActivityAt?: string | null;
  startedAt?: string | null;
  createdAt?: string | null;
};

/** True when the interview began, is still open, and heartbeats stopped. */
export function isHeartbeatStale(
  s: LinkSessionState,
  nowMs: number = Date.now(),
  graceMs: number = HEARTBEAT_GRACE_MS,
): boolean {
  if (s.status !== "IN_PROGRESS" || !s.interviewBeganAt) return false;
  const last = s.lastHeartbeatAt ?? s.interviewBeganAt;
  return nowMs - new Date(last).getTime() > graceMs;
}

/** The session can no longer be (re)entered through its invite link. */
export function isLinkConsumed(status: string | null | undefined): boolean {
  return status === "COMPLETED" || status === "ABANDONED" || status === "DISQUALIFIED";
}

/** An abandoned attempt doesn't burn the invite: the link starts a fresh attempt. */
export function canRestartFromLink(status: string | null | undefined): boolean {
  return status === "ABANDONED";
}

/** What opening an invite link does with the candidate's linked session. */
export function inviteSessionAction(status: string | null | undefined): "create" | "restart" | "reuse" {
  if (!status) return "create";
  return canRestartFromLink(status) ? "restart" : "reuse";
}

/** Same-tab start retries may re-confirm a begun interview for this long. */
export const START_RETRY_WINDOW_MS = 10 * 60_000;

export type StartDecision =
  | { action: "start" }
  | { action: "resume" }
  | { action: "abandon_stale" }
  | { action: "expired"; status: string };

/**
 * POST /api/session/start. Idempotent for the tab that started it: a retry
 * (lost response, transient error, Retry button) re-confirms the same session
 * while its heartbeat is fresh. A fresh tab on a begun interview is still
 * refused, so the link stays one-time for everyone else.
 */
export function decideStart(
  s: LinkSessionState,
  opts: { retry?: boolean; nowMs?: number } = {},
): StartDecision {
  const now = opts.nowMs ?? Date.now();
  if (s.status !== "IN_PROGRESS") return { action: "expired", status: s.status };
  if (!s.interviewBeganAt) return { action: "start" };
  if (isHeartbeatStale(s, now)) return { action: "abandon_stale" };
  if (opts.retry && now - new Date(s.interviewBeganAt).getTime() <= START_RETRY_WINDOW_MS) {
    return { action: "resume" };
  }
  return { action: "expired", status: s.status };
}

export type StartResult =
  | { ok: true }
  | { ok: false; expired: true; status?: string }
  | { ok: false; expired?: false; error: string };

/** Error text from a JSON body; rate-limit bodies nest it as `{ error: { message } }`. */
function errorText(body: unknown, fallback: string): string {
  const e = (body as { error?: unknown } | null)?.error;
  if (typeof e === "string" && e) return e;
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : fallback;
}

const START_FAILED = "Could not start this interview. Check your connection and try again.";

/**
 * Client side of the start call: retries network errors, 5xx and 429 with
 * backoff. Every call after the first is flagged `retry` so the server can
 * recognise a start that already landed.
 */
export async function startSessionWithRetry(
  sessionId: string,
  opts: {
    fetchFn?: typeof fetch;
    delaysMs?: number[];
    sleep?: (ms: number) => Promise<void>;
    /** The caller already sent a start for this session (Retry button). */
    retry?: boolean;
  } = {},
): Promise<StartResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const delays = opts.delaysMs ?? [1_000, 2_000, 4_000];
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let error = START_FAILED;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    let wait = delays[attempt];
    try {
      const baseDevice = collectDeviceInfo();
      const proctoringMode = typeof window !== "undefined" ? getProctoringMode() : undefined;
      const device = baseDevice
        ? { ...baseDevice, ...(proctoringMode ? { proctoringMode } : {}) }
        : proctoringMode
          ? { proctoringMode }
          : undefined;
      const res = await fetchFn("/api/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          retry: !!opts.retry || attempt > 0,
          ...(proctoringMode ? { proctoringMode } : {}),
          ...(device ? { device } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { expired?: boolean; status?: string };
      if (body.expired) return { ok: false, expired: true, status: body.status };
      if (res.ok) return { ok: true };
      error = errorText(body, START_FAILED);
      if (res.status !== 429 && res.status < 500) return { ok: false, error };
      const retryAfter = Number(res.headers.get("Retry-After"));
      if (res.status === 429 && retryAfter > 0) wait = Math.min(retryAfter * 1_000, 10_000);
    } catch {
      error = START_FAILED;
    }
    if (wait === undefined) break;
    await sleep(wait);
  }
  return { ok: false, error };
}

/**
 * The invite link's deadline (candidates.expiresAt) has passed and the candidate never finished.
 * A COMPLETED / DISQUALIFIED session is done, so its link is not "expired" in any useful sense.
 */
export function isLinkExpired(opts: {
  session?: { status?: string | null } | null;
  expiresAt?: string | null;
  nowMs?: number;
}): boolean {
  const status = opts.session?.status ?? null;
  if (status === "COMPLETED" || status === "DISQUALIFIED") return false;
  if (!opts.expiresAt) return false;
  const t = new Date(opts.expiresAt).getTime();
  return Number.isFinite(t) && t < (opts.nowMs ?? Date.now());
}

/**
 * Fallback length for the post-expiry hard cap when the interview has no time limit.
 * Long enough for any real interview; stops a began session running forever past its deadline.
 */
export const UNTIMED_INTERVIEW_CAP_MINUTES = 120;

/**
 * Latest moment a session that began before the invite deadline may keep writing once the
 * deadline has passed: interviewBeganAt + time limit + LATE_WRITE_GRACE_MS. NaN if not begun.
 */
export function postExpiryHardCapMs(
  s: { interviewBeganAt?: string | null },
  timeLimitMinutes?: number | null,
): number {
  const began = s.interviewBeganAt ? Date.parse(s.interviewBeganAt) : NaN;
  if (!Number.isFinite(began)) return NaN;
  const minutes =
    typeof timeLimitMinutes === "number" && Number.isFinite(timeLimitMinutes) && timeLimitMinutes > 0
      ? timeLimitMinutes
      : UNTIMED_INTERVIEW_CAP_MINUTES;
  return began + minutes * 60_000 + LATE_WRITE_GRACE_MS;
}

/**
 * The invite deadline has passed for this session. A pre-flight session (or one that began
 * after the deadline) is expired as soon as expiresAt passes. An interview that began before
 * expiresAt may still finish, but only until the hard cap (began + time limit + grace).
 * Before expiresAt nothing is capped here (the interview's own timer applies).
 */
export function inviteExpiredForSession(
  s: { interviewBeganAt?: string | null },
  inviteExpiresAt: string | null | undefined,
  nowMs: number = Date.now(),
  timeLimitMinutes?: number | null,
): boolean {
  if (!inviteExpiresAt) return false;
  const exp = Date.parse(inviteExpiresAt);
  if (!Number.isFinite(exp) || exp >= nowMs) return false;
  const began = s.interviewBeganAt ? Date.parse(s.interviewBeganAt) : NaN;
  if (!(Number.isFinite(began) && began <= exp)) return true;
  return nowMs > postExpiryHardCapMs(s, timeLimitMinutes);
}

/**
 * Candidate-facing "this invite link has expired" (getByToken → expired page). COMPLETED /
 * DISQUALIFIED links show their own end screens. A live interview that began before the
 * deadline stays usable until its hard cap; anything else (no session, pre-flight, abandoned)
 * is expired as soon as expiresAt passes.
 */
export function inviteLinkExpired(opts: {
  session?: { status?: string | null; interviewBeganAt?: string | null } | null;
  expiresAt?: string | null;
  timeLimitMinutes?: number | null;
  nowMs?: number;
}): boolean {
  const status = opts.session?.status ?? null;
  if (status === "COMPLETED" || status === "DISQUALIFIED") return false;
  const now = opts.nowMs ?? Date.now();
  if (status === "IN_PROGRESS") {
    return inviteExpiredForSession(opts.session ?? {}, opts.expiresAt, now, opts.timeLimitMinutes);
  }
  return inviteExpiredForSession({}, opts.expiresAt, now);
}

/** Final transcript flush / tab-close beacon races may still land this long after a session ends. */
export const LATE_WRITE_GRACE_MS = 2 * 60_000;

export type CandidateWriteSession = LinkSessionState & {
  supersededAt?: string | null;
  endReason?: string | null;
  completedAt?: string | null;
};

/**
 * Whether candidate writes may land on a session:
 *  live   – open IN_PROGRESS session (not superseded, invite not expired before it began)
 *  grace  – just ended (COMPLETED, or ABANDONED after the interview began) within
 *           LATE_WRITE_GRACE_MS of the last sign of life: only transcript lines / completion
 *  closed – everything else (superseded, disqualified, never started, long ended)
 */
export function candidateWriteWindow(
  s: CandidateWriteSession,
  opts: { inviteExpiresAt?: string | null; nowMs?: number; timeLimitMinutes?: number | null } = {},
): "live" | "grace" | "closed" {
  const now = opts.nowMs ?? Date.now();
  if (s.supersededAt) return "closed";
  if (s.status === "IN_PROGRESS") {
    return inviteExpiredForSession(s, opts.inviteExpiresAt, now, opts.timeLimitMinutes) ? "closed" : "live";
  }
  const recent = (...isos: (string | null | undefined)[]) => {
    const ts = isos.map((v) => (v ? Date.parse(v) : NaN)).filter((v) => Number.isFinite(v));
    return ts.length > 0 && now - Math.max(...ts) <= LATE_WRITE_GRACE_MS;
  };
  if (s.status === "COMPLETED") return recent(s.completedAt) ? "grace" : "closed";
  if (s.status === "ABANDONED") {
    if (!s.interviewBeganAt || s.endReason === NEVER_STARTED_END_REASON) return "closed";
    return recent(s.lastHeartbeatAt, s.lastActivityAt) ? "grace" : "closed";
  }
  return "closed";
}

/** True when the recruiter should issue a new token (not merely resend the current one). */
export function needsFreshInviteLink(opts: {
  session?: LinkSessionState | null;
  expiresAt?: string | null;
  nowMs?: number;
}): boolean {
  const now = opts.nowMs ?? Date.now();
  const status = opts.session?.status ?? null;
  if (status === "COMPLETED" || status === "DISQUALIFIED") return false;
  if (status === "ABANDONED") return true;
  if (opts.session && isHeartbeatStale(opts.session, now)) return true;
  if (opts.expiresAt && new Date(opts.expiresAt).getTime() < now) return true;
  return false;
}
