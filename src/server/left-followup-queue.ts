/**
 * Delayed "you left your interview" follow-up: schedule on abandon, cancel on completion,
 * send when due. Pure of server-only imports: the database, clock, sender and audit sink
 * are injected so the lifecycle can be unit-tested with an in-memory fake.
 *
 * State lives on candidates (migration 58): followupDueAt / followupDueSessionId / followupDueToken.
 *  - schedule: abandon of a session (never sends).
 *  - cancel:   any completion clears it, and a "followup_sent" decision goes back to "none".
 *  - process:  sweeper picks due rows, TAKES each one (atomic clear) so concurrent sweeps can't
 *              both send, re-reads the candidate, then sends or skips with a logged reason.
 *              claimFollowup (one send per invite token) still guards the actual send.
 * If migration 58 is missing, nothing is sent (never fall back to an immediate send).
 */
import type { FollowupDb } from "./followup-claim";
import {
  decideDueFollowup,
  type FollowupSkipReason,
} from "@/lib/left-followup-policy";

export interface QueueLogger {
  info(...a: unknown[]): void;
  warn(...a: unknown[]): void;
  error(...a: unknown[]): void;
}

export interface QueueDeps {
  db: FollowupDb;
  now: () => number;
  delayMs: number;
  log: QueueLogger;
  /** Sends the WhatsApp for an abandoned session (scheduled mode: re-validates and claims). */
  send: (sessionId: string) => Promise<{ status: "sent" | "failed" | "skipped"; error?: string }>;
  /** Best-effort audit entry shown on the session's error log. */
  audit?: (sessionId: string | null, message: string, context?: Record<string, unknown>) => Promise<void> | void;
}

const MISSING_COLUMN = /^(42703|PGRST204|PGRST200)$/;
type DbError = { code?: string; message?: string } | null | undefined;

export function isMissingDueColumn(error: DbError): boolean {
  return !!error && MISSING_COLUMN.test(String(error.code ?? "")) && /followupDue/.test(String(error.message ?? ""));
}

const CLEAR_DUE = { followupDueAt: null, followupDueSessionId: null, followupDueToken: null } as const;

async function audit(deps: QueueDeps, sessionId: string | null, message: string, context?: Record<string, unknown>) {
  try {
    await deps.audit?.(sessionId, message, context);
  } catch {
    /* audit is best-effort */
  }
}

/** Newest session of the candidate by creation time. */
async function latestSession(db: FollowupDb, candidateId: string) {
  const { data } = await db
    .from("sessions")
    .select("id, status, createdAt")
    .eq("candidateId", candidateId)
    .order("createdAt", { ascending: false })
    .limit(1);
  const row = Array.isArray(data) ? data[0] : data;
  return (row as { id: string; status: string | null } | undefined) ?? null;
}

export type ScheduleResult = { scheduled: boolean; reason?: FollowupSkipReason | "columns_missing" | "no_candidate" | "not_abandoned" | "error" };

/** Abandon hook: record a pending follow-up due after the delay. Never sends. */
export async function scheduleLeftFollowup(deps: QueueDeps, sessionId: string): Promise<ScheduleResult> {
  const { db } = deps;
  const { data: session } = await db
    .from("sessions")
    .select("id, status, candidateId, interviewId")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session?.candidateId || !session.interviewId) return { scheduled: false, reason: "no_candidate" };
  if (session.status !== "ABANDONED") return { scheduled: false, reason: "not_abandoned" };

  const { data: interview } = await db.from("interviews").select("autoLeftFollowup").eq("id", session.interviewId).maybeSingle();
  if (!interview?.autoLeftFollowup) {
    deps.log.info("left follow-up not scheduled: auto follow-up is off", sessionId);
    return { scheduled: false, reason: "auto_off" };
  }

  const { data: cand } = await db
    .from("candidates")
    .select("id, inviteToken, followupSentToken")
    .eq("id", session.candidateId)
    .maybeSingle();
  if (!cand?.inviteToken) return { scheduled: false, reason: "no_candidate" };
  if (cand.followupSentToken === cand.inviteToken) {
    deps.log.info("left follow-up not scheduled: already sent for this link", sessionId);
    return { scheduled: false, reason: "already_sent" };
  }

  const dueAt = new Date(deps.now() + deps.delayMs).toISOString();
  const { error } = await db
    .from("candidates")
    .update({ followupDueAt: dueAt, followupDueSessionId: sessionId, followupDueToken: cand.inviteToken })
    .eq("id", cand.id)
    .eq("inviteToken", cand.inviteToken);
  if (error) {
    if (isMissingDueColumn(error)) {
      deps.log.error("left follow-up NOT scheduled: apply db/init/58-left-followup-pending.sql", sessionId);
      return { scheduled: false, reason: "columns_missing" };
    }
    deps.log.error("left follow-up scheduling failed", sessionId, error.message);
    return { scheduled: false, reason: "error" };
  }
  deps.log.info(`left follow-up scheduled for ${dueAt}`, sessionId);
  await audit(deps, sessionId, `Follow-up WhatsApp scheduled for ${dueAt} (sent only if the candidate has not returned).`, { dueAt });
  return { scheduled: true };
}

/**
 * Completion hook (any path, including a late ABANDONED→COMPLETED or a later session of the
 * same candidate): cancel the pending follow-up and undo a "followup_sent" decision.
 */
export async function cancelLeftFollowupOnCompletion(deps: QueueDeps, sessionId: string): Promise<{ cancelled: boolean; decisionReset: boolean }> {
  const { db } = deps;
  const out = { cancelled: false, decisionReset: false };
  const { data: session } = await db.from("sessions").select("id, status, candidateId, supersededAt").eq("id", sessionId).maybeSingle();
  if (!session?.candidateId || session.status !== "COMPLETED" || session.supersededAt) return out;
  const candidateId = String(session.candidateId);

  const cols = "id, inviteToken, decisionStatus, followupSentAt, followupSentToken";
  const first = await db.from("candidates").select(`${cols}, followupDueAt`).eq("id", candidateId).maybeSingle();
  let cand = first.data;
  let hasDueColumns = true;
  if (first.error) {
    if (!isMissingDueColumn(first.error)) return out;
    hasDueColumns = false;
    cand = (await db.from("candidates").select(cols).eq("id", candidateId).maybeSingle()).data;
  }
  if (!cand) return out;

  if (hasDueColumns && cand.followupDueAt) {
    const { error: clrErr } = await db.from("candidates").update({ ...CLEAR_DUE }).eq("id", candidateId);
    if (!clrErr) {
      out.cancelled = true;
      deps.log.info("pending left follow-up cancelled: candidate completed", candidateId);
      await audit(deps, sessionId, "Pending follow-up WhatsApp cancelled: the candidate completed the interview.");
    }
  }

  // A follow-up already went out for this link, then the candidate finished: the "Follow-up sent"
  // outcome is stale (they need normal review). Only touches the auto-set value, never approve/reject.
  const sentForThisLink = !!cand.followupSentAt && !!cand.inviteToken && cand.followupSentToken === cand.inviteToken;
  if (cand.decisionStatus === "followup_sent" && sentForThisLink) {
    const { data: reset, error: rErr } = await db
      .from("candidates")
      .update({ decisionStatus: "none" })
      .eq("id", candidateId)
      .eq("decisionStatus", "followup_sent")
      .select("id");
    if (!rErr && Array.isArray(reset) && reset.length > 0) {
      out.decisionReset = true;
      deps.log.info("decisionStatus followup_sent → none: candidate completed after the follow-up", candidateId);
      await audit(deps, sessionId, "Candidate completed after an incomplete-interview follow-up was sent; decision reset from 'Follow-up sent' to none.");
    }
  }
  return out;
}

export type ProcessSummary = { due: number; taken: number; sent: number; failed: number; skipped: number };

/** Sweeper hook: send (or skip with a reason) every follow-up that is due. Idempotent and concurrency-safe. */
export async function processDueLeftFollowups(deps: QueueDeps, opts: { limit?: number } = {}): Promise<ProcessSummary> {
  const { db } = deps;
  const out: ProcessSummary = { due: 0, taken: 0, sent: 0, failed: 0, skipped: 0 };
  const nowIso = new Date(deps.now()).toISOString();
  const { data: rows, error } = await db
    .from("candidates")
    .select("id, inviteToken, expiresAt, followupSentToken, followupDueAt, followupDueSessionId, followupDueToken, revokedInviteTokens")
    .not("followupDueAt", "is", null)
    .lte("followupDueAt", nowIso)
    .order("followupDueAt", { ascending: true })
    .limit(opts.limit ?? 20);
  if (error) {
    if (!isMissingDueColumn(error)) deps.log.error("due left follow-up query failed", error.message);
    return out;
  }
  const due = (rows ?? []) as Array<{
    id: string;
    inviteToken: string | null;
    expiresAt: string | null;
    followupSentToken: string | null;
    followupDueAt: string;
    followupDueSessionId: string | null;
    followupDueToken: string | null;
    revokedInviteTokens: string[] | null;
  }>;
  out.due = due.length;

  for (const c of due) {
    // TAKE: clear only if the row still holds the due time we read. A concurrent sweep (or a new
    // schedule/cancel) changes it, so exactly one worker proceeds per scheduled follow-up.
    const { data: taken, error: takeErr } = await db
      .from("candidates")
      .update({ ...CLEAR_DUE })
      .eq("id", c.id)
      .eq("followupDueAt", c.followupDueAt)
      .select("id");
    if (takeErr || !Array.isArray(taken) || taken.length === 0) continue;
    out.taken++;

    const sessionId = c.followupDueSessionId;
    const skip = async (reason: string, message: string) => {
      out.skipped++;
      deps.log.info(`left follow-up skipped (${reason}): ${message}`, c.id);
      await audit(deps, sessionId, `Follow-up WhatsApp skipped (${reason}): ${message}`, { reason });
    };
    if (!sessionId) {
      await skip("session_missing", "No abandoned session was recorded.");
      continue;
    }

    const [{ data: dueSession }, latest] = await Promise.all([
      db.from("sessions").select("id, status, interviewId, supersededAt, lastHeartbeatAt, lastActivityAt").eq("id", sessionId).maybeSingle(),
      latestSession(db, c.id),
    ]);
    let auto: boolean | null = null;
    if (dueSession?.interviewId) {
      const { data: interview } = await db.from("interviews").select("autoLeftFollowup").eq("id", dueSession.interviewId).maybeSingle();
      auto = interview ? !!interview.autoLeftFollowup : null;
    }
    const decision = decideDueFollowup({
      nowMs: deps.now(),
      delayMs: deps.delayMs,
      dueAt: c.followupDueAt,
      dueToken: c.followupDueToken,
      candidate: { inviteToken: c.inviteToken, expiresAt: c.expiresAt, followupSentToken: c.followupSentToken },
      revokedTokens: c.revokedInviteTokens,
      dueSession,
      latest,
      autoLeftFollowup: auto,
    });
    if (decision.action === "skip") {
      await skip(decision.reason, decision.message);
      continue;
    }

    const r = await deps.send(sessionId);
    if (r.status === "sent") out.sent++;
    else if (r.status === "failed") out.failed++;
    else out.skipped++;
    deps.log.info(`left follow-up ${r.status}${r.error ? `: ${r.error}` : ""}`, c.id);
    await audit(deps, sessionId, `Follow-up WhatsApp ${r.status}${r.error ? `: ${r.error}` : ""}.`, { status: r.status });
  }
  return out;
}
