import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ActivitySegment } from "@/app/api/voice/save/logic";
import { canAbandon, isHeartbeatStale, type EndReason } from "@/lib/session-link";
import { REPORT_DELAY_AFTER_ABANDON_MS, REPORT_DELAY_AFTER_COMPLETE_MS } from "@/lib/session-report-policy";
import { reachedClosing } from "@/lib/session-activity";
import { createLogger } from "@/lib/logger";

const log = createLogger("session-lifecycle");

/**
 * Trace how a session ended (endReason + which code path ended it) in the app log and the
 * session's error log, so "why was this candidate marked abandoned?" is answerable later.
 * Best-effort: never throws.
 */
async function recordSessionEnd(
  sessionId: string,
  info: { status: "ABANDONED" | "COMPLETED"; endReason: string; source: string; heartbeatAgeMs: number | null; finished: boolean },
): Promise<void> {
  const msg = `Session ${info.status} (endReason ${info.endReason}, via ${info.source}${
    info.heartbeatAgeMs != null ? `, last heartbeat ${Math.round(info.heartbeatAgeMs / 1000)}s ago` : ""
  }, closing line ${info.finished ? "seen" : "not seen"})`;
  log.info(`${msg} [${sessionId}]`);
  try {
    const { recordSessionError } = await import("@/lib/session-error-log-server");
    await recordSessionError(
      { sessionId, category: "other", severity: "info", source: "session-lifecycle", message: msg, context: { ...info } },
      { reopenGroups: false },
    );
  } catch {
    /* trace only */
  }
}

/** The interviewer already said goodbye (last few saved lines). False on any read error. */
export async function interviewReachedClosing(sessionId: string): Promise<boolean> {
  try {
    const { data: msgs } = await supabaseAdmin
      .from("messages")
      .select("role, content, timestamp")
      .eq("sessionId", sessionId)
      .order("timestamp", { ascending: false })
      .limit(6);
    return reachedClosing(((msgs ?? []) as { role: string; content: string }[]).reverse());
  } catch {
    return false;
  }
}

/**
 * End an in-progress session (link becomes unusable). ABANDONED normally; if
 * the interviewer had already said goodbye (only the completion call was
 * lost), it's recorded as COMPLETED. Only touches IN_PROGRESS rows so it can
 * never undo a completion. Returns the new status, or false.
 */
export async function abandonSession(
  sessionId: string,
  reason: EndReason,
  /** Which code path ended it (route / sweep / admin); logged for traceability. */
  source: string = "unspecified",
): Promise<false | "ABANDONED" | "COMPLETED"> {
  const { data: session } = await supabaseAdmin
    .from("sessions")
    .select("id, status, activitySegments, lastHeartbeatAt, interviewBeganAt")
    .eq("id", sessionId)
    .maybeSingle();
  // Pre-flight (info, photo, mic / screen checks): the interview has not started,
  // so leaving, reloading or losing network never abandons it. Same link keeps working.
  if (!canAbandon(session as { status?: string; interviewBeganAt?: string | null } | null)) return false;
  if (!session) return false;

  // Close open activity at the last moment we knew the candidate was there.
  const leftAt = (session.lastHeartbeatAt as string | null) ?? new Date().toISOString();
  const segments = ((session.activitySegments ?? []) as ActivitySegment[]).map((s) =>
    s.leftAt === null ? { ...s, leftAt } : s,
  );

  const finished = await interviewReachedClosing(sessionId);

  const write = (withReason: boolean) =>
    supabaseAdmin
      .from("sessions")
      .update(
        finished
          ? { status: "COMPLETED", completedAt: leftAt, ...(withReason ? { endReason: "COMPLETED" } : {}), activitySegments: segments }
          : { status: "ABANDONED", ...(withReason ? { endReason: reason } : {}), activitySegments: segments },
      )
      .eq("id", sessionId)
      .eq("status", "IN_PROGRESS")
      .select("id");
  let { data: updated, error } = await write(true);
  // Older DB without migration 18's endReason column: write the core fields.
  if (error && /endReason|42703|PGRST204/.test(`${error.code} ${error.message}`)) ({ data: updated, error } = await write(false));
  const ended = !error && Array.isArray(updated) && updated.length > 0;
  if (ended) {
    const lastBeat = session.lastHeartbeatAt ? Date.parse(String(session.lastHeartbeatAt)) : NaN;
    void recordSessionEnd(sessionId, {
      status: finished ? "COMPLETED" : "ABANDONED",
      endReason: finished ? "COMPLETED" : reason,
      source,
      heartbeatAgeMs: Number.isFinite(lastBeat) ? Date.now() - lastBeat : null,
      finished,
    });
  }
  if (ended && finished) {
    void import("@/server/left-interview-followup")
      .then(({ cancelLeftFollowupForCompletedSession }) => cancelLeftFollowupForCompletedSession(sessionId))
      .catch(() => undefined);
    void import("@/lib/session-report-server")
      .then(({ scheduleSessionReport }) =>
        scheduleSessionReport(sessionId, "completed:closing-reached", REPORT_DELAY_AFTER_COMPLETE_MS),
      )
      .catch(() => undefined);
    return "COMPLETED";
  }
  if (ended) {
    // Left early: still build a report from whatever was answered (skipped when
    // there are no answers). Delayed so a late completion / last batch lands first.
    void import("@/lib/session-report-server")
      .then(({ scheduleSessionReport }) =>
        scheduleSessionReport(sessionId, `abandoned:${reason}`, REPORT_DELAY_AFTER_ABANDON_MS),
      )
      .catch(() => undefined);
    void import("@/server/left-interview-followup")
      .then(({ notifyCandidateLeftInterview }) => notifyCandidateLeftInterview(sessionId))
      .catch(() => undefined);
  }
  return ended ? "ABANDONED" : false;
}

/**
 * Lazy expiry: if the heartbeat is stale, abandon now and return the updated
 * status. Safe to call on every read of a session.
 */
export async function expireIfStale<
  T extends {
    id: string;
    status: string;
    interviewBeganAt?: string | null;
    lastHeartbeatAt?: string | null;
    lastActivityAt?: string | null;
    startedAt?: string | null;
    createdAt?: string | null;
  },
>(session: T, source: string = "read:expireIfStale"): Promise<T> {
  // Pre-flight sessions are never stale-abandoned (isHeartbeatStale needs interviewBeganAt).
  if (isHeartbeatStale(session)) {
    const ended = await abandonSession(session.id, "DISCONNECTED", source);
    return { ...session, status: ended || "ABANDONED" };
  }
  return session;
}

export async function expireSessionsIfStale<T extends Parameters<typeof expireIfStale>[0]>(
  sessions: T[],
): Promise<T[]> {
  return Promise.all(sessions.map((s) => expireIfStale(s)));
}

/** True when this token was rotated off a candidate by "Send new link". */
export async function isRevokedInviteToken(token: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("candidates")
    .select("id")
    .contains("revokedInviteTokens", [token])
    .limit(1)
    .maybeSingle();
  return !!data;
}

export async function expireNestedSession<
  T extends { session?: Parameters<typeof expireIfStale>[0] | null },
>(row: T): Promise<T> {
  const session = row.session;
  if (!session || typeof session !== "object" || Array.isArray(session) || !("id" in session)) {
    return row;
  }
  return { ...row, session: await expireIfStale(session) };
}
