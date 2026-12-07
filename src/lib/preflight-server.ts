import { supabaseAdmin } from "@/lib/supabase/admin";
import { readCapabilityFromCookieHeader, sessionCapabilityOk } from "@/lib/session-capability";
import { EXPIRED_INVITE_MESSAGE, inviteExpiredForSession } from "@/lib/session-link";
import {
  isPreflightEventStatus,
  isPreflightEventType,
  shouldDedupePreflightEvent,
  type DeviceInfo,
} from "@/lib/preflight";

const eventsTable = "session_preflight_events";

export type RecordPreflightInput = {
  candidateId?: string | null;
  sessionId?: string | null;
  inviteToken?: string | null;
  type: string;
  status: string;
  detail?: Record<string, unknown> | null;
  device?: DeviceInfo | Record<string, unknown> | null;
};

/**
 * Insert a preflight event (deduped) and bump the session's lastActivityAt /
 * preflightStep. Safe to call from the public API and from invite handlers.
 */
export async function recordPreflightEvent(
  input: RecordPreflightInput,
): Promise<{ ok: true; deduped: boolean } | { ok: false; error: string }> {
  if (!isPreflightEventType(input.type) || !isPreflightEventStatus(input.status)) {
    return { ok: false, error: "Invalid event" };
  }

  const candidateId = input.candidateId ?? null;
  const sessionId = input.sessionId ?? null;
  const inviteToken = input.inviteToken ?? null;
  if (!candidateId && !sessionId && !inviteToken) {
    return { ok: false, error: "Missing session" };
  }

  // Heartbeats only refresh activity — don't fill the event log.
  if (input.type === "heartbeat") {
    if (sessionId) await touchSession(sessionId, null, input.device);
    return { ok: true, deduped: true };
  }

  const last = await findLatestForType(input.type, { candidateId, sessionId, inviteToken });
  if (shouldDedupePreflightEvent(input.type, input.status, last)) {
    if (sessionId) await touchSession(sessionId, input.type, input.device);
    return { ok: true, deduped: true };
  }

  const row = {
    candidateId,
    sessionId,
    inviteToken,
    type: input.type,
    status: input.status,
    detail: input.detail ?? {},
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabaseAdmin.from(eventsTable) as any).insert(row);
  if (error) {
    // Unique link_opened index: treat conflict as a successful dedupe.
    if (String(error.code) === "23505" && input.type === "link_opened") {
      if (sessionId) await touchSession(sessionId, input.type, input.device);
      return { ok: true, deduped: true };
    }
    return { ok: false, error: "Could not record event" };
  }

  if (sessionId) await touchSession(sessionId, input.type === "error" ? null : input.type, input.device);
  return { ok: true, deduped: false };
}

/**
 * Latest recorded event for `type` (any status) scoped to the active session
 * first, so a `started -> stopped -> started` recovery or a new attempt under
 * the same invite token is never blocked by an earlier matching-status row.
 */
async function findLatestForType(
  type: string,
  ids: { candidateId: string | null; sessionId: string | null; inviteToken: string | null },
): Promise<{ status: string; createdAt: string } | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = (supabaseAdmin.from(eventsTable) as any)
    .select("status, createdAt")
    .eq("type", type)
    .order("createdAt", { ascending: false })
    .limit(1);

  if (ids.sessionId) q = q.eq("sessionId", ids.sessionId);
  else if (ids.inviteToken) q = q.eq("inviteToken", ids.inviteToken);
  else if (ids.candidateId) q = q.eq("candidateId", ids.candidateId);

  const { data } = await q.maybeSingle();
  return data ? { status: data.status, createdAt: data.createdAt } : null;
}

async function touchSession(
  sessionId: string,
  step: string | null,
  device?: DeviceInfo | Record<string, unknown> | null,
) {
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { lastActivityAt: now };
  if (step && step !== "heartbeat") patch.preflightStep = step;
  if (device && typeof device === "object") patch.preflightDevice = device;
  const { error } = await supabaseAdmin.from("sessions").update(patch).eq("id", sessionId);
  if (error && (patch.preflightStep || patch.preflightDevice)) {
    await supabaseAdmin.from("sessions").update({ lastActivityAt: now }).eq("id", sessionId);
  }
}

type PreflightSession = {
  id: string;
  candidateId?: string | null;
  status: string;
  supersededAt?: string | null;
  interviewBeganAt?: string | null;
  capabilityRequired?: boolean | null;
};

/** interviews.timeLimitMinutes from a candidates row joined with `interview:interviews(timeLimitMinutes)`. */
function timeLimitOf(row: unknown): number | null {
  const v = (row as { interview?: { timeLimitMinutes?: unknown } | null } | null)?.interview?.timeLimitMinutes;
  return typeof v === "number" ? v : null;
}

const PREFLIGHT_SESSION_COLUMNS = "id, candidateId, status, supersededAt, interviewBeganAt, capabilityRequired";

/** Session-level writes (lastActivityAt, preflightStep, device) need an open session and its capability. */
function canTouchSession(
  session: PreflightSession,
  capabilityToken: string | null,
  inviteExpiresAt: string | null,
  timeLimitMinutes: number | null = null,
): boolean {
  return (
    session.status === "IN_PROGRESS" &&
    !session.supersededAt &&
    !inviteExpiredForSession(session, inviteExpiresAt, Date.now(), timeLimitMinutes) &&
    sessionCapabilityOk(session, capabilityToken)
  );
}

/**
 * Resolve the invite token / in-progress session that is allowed to post events.
 * `cookieHeader` is the request's Cookie header (session capability).
 */
export async function authorizePreflightSource(opts: {
  token?: string | null;
  sessionId?: string | null;
  cookieHeader?: string | null;
}): Promise<
  | { ok: true; candidateId: string | null; sessionId: string | null; inviteToken: string | null }
  | { ok: false; status: number; error: string; expired?: boolean }
> {
  const token = opts.token?.trim() || null;
  const sessionId = opts.sessionId?.trim() || null;
  if (!token && !sessionId) return { ok: false, status: 400, error: "Missing token" };
  const capability = (id: string) => readCapabilityFromCookieHeader(opts.cookieHeader, id);

  if (token) {
    const { data: candidate } = await supabaseAdmin
      .from("candidates")
      .select("id, sessionId, inviteToken, expiresAt, interview:interviews(timeLimitMinutes)")
      .eq("inviteToken", token)
      .maybeSingle();
    if (!candidate) return { ok: false, status: 404, error: "Invalid link" };
    const expiresAt = (candidate.expiresAt as string | null) ?? null;
    const timeLimitMinutes = timeLimitOf(candidate);

    // Any session id (the caller's or the linked one) must belong to this invite;
    // session writes additionally need an open session and its capability.
    let resolvedSession: string | null = null;
    let target: PreflightSession | null = null;
    const targetId = sessionId || (candidate.sessionId as string | null);
    if (targetId) {
      const { data: session } = await supabaseAdmin
        .from("sessions")
        .select(PREFLIGHT_SESSION_COLUMNS)
        .eq("id", targetId)
        .maybeSingle();
      const belongs =
        !!session && (session.candidateId === candidate.id || session.id === candidate.sessionId);
      if (sessionId && !belongs) return { ok: false, status: 403, error: "Invalid session" };
      if (belongs) target = session as PreflightSession;
    }
    // Past the deadline: 410 in every case, unless this is an interview that began before
    // the deadline and is still inside its hard cap (mid-interview screen-share events).
    if (inviteExpiredForSession(target ?? {}, expiresAt, Date.now(), timeLimitMinutes)) {
      return { ok: false, status: 410, error: EXPIRED_INVITE_MESSAGE, expired: true };
    }
    if (target && canTouchSession(target, capability(target.id), expiresAt, timeLimitMinutes)) {
      resolvedSession = target.id;
    }
    return {
      ok: true,
      candidateId: candidate.id as string,
      sessionId: resolvedSession,
      inviteToken: candidate.inviteToken as string,
    };
  }

  const { data: session } = await supabaseAdmin
    .from("sessions")
    .select(PREFLIGHT_SESSION_COLUMNS)
    .eq("id", sessionId!)
    .maybeSingle();
  if (!session) return { ok: false, status: 404, error: "Not found" };
  if (!sessionCapabilityOk(session as PreflightSession, capability(sessionId!))) {
    return { ok: false, status: 403, error: "Invalid session" };
  }
  type InviteRow = { id: string; inviteToken: string | null; expiresAt: string | null };
  let candidate: InviteRow | null = null;
  let timeLimitMinutes: number | null = null;
  if (session.candidateId) {
    const { data } = await supabaseAdmin
      .from("candidates")
      .select("id, inviteToken, expiresAt, interview:interviews(timeLimitMinutes)")
      .eq("id", session.candidateId)
      .maybeSingle();
    candidate = (data as InviteRow | null) ?? null;
    timeLimitMinutes = timeLimitOf(data);
  }
  if (inviteExpiredForSession(session as PreflightSession, candidate?.expiresAt ?? null, Date.now(), timeLimitMinutes)) {
    return { ok: false, status: 410, error: EXPIRED_INVITE_MESSAGE, expired: true };
  }
  if (!canTouchSession(session as PreflightSession, capability(sessionId!), candidate?.expiresAt ?? null, timeLimitMinutes)) {
    return { ok: false, status: 409, error: "Session is no longer active" };
  }
  if (session.candidateId) {
    return {
      ok: true,
      candidateId: candidate?.id ?? (session.candidateId as string | null),
      sessionId: session.id as string,
      inviteToken: candidate?.inviteToken ?? null,
    };
  }
  return { ok: true, candidateId: null, sessionId: session.id as string, inviteToken: null };
}


/**
 * Latest preflight event of one type for a session. `unavailable` means the
 * events table could not be read (do not block the interview start).
 */
export async function latestPreflightEvent(
  sessionId: string,
  type: string,
): Promise<{ status: string; detail?: Record<string, unknown> | null; createdAt: string } | null | "unavailable"> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseAdmin.from(eventsTable) as any)
      .select("status, detail, createdAt")
      .eq("sessionId", sessionId)
      .eq("type", type)
      .order("createdAt", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return "unavailable";
    return data
      ? {
          status: data.status as string,
          detail: (data.detail as Record<string, unknown> | null) ?? null,
          createdAt: data.createdAt as string,
        }
      : null;
  } catch {
    return "unavailable";
  }
}

export async function listPreflightEvents(candidateId: string): Promise<unknown[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseAdmin.from(eventsTable) as any)
      .select("id, candidateId, sessionId, inviteToken, type, status, detail, createdAt")
      .eq("candidateId", candidateId)
      .order("createdAt", { ascending: true });
    if (error) return [];
    return data ?? [];
  } catch {
    return [];
  }
}

/**
 * Like listPreflightEvents, but says whether the events table exists
 * (migration 27). `available: false` → the panel shows a note, not "Not yet".
 */
export async function listPreflightEventsWithStatus(
  candidateId: string,
): Promise<{ events: unknown[]; available: boolean }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseAdmin.from(eventsTable) as any)
      .select("id, candidateId, sessionId, inviteToken, type, status, detail, createdAt")
      .eq("candidateId", candidateId)
      .order("createdAt", { ascending: true });
    if (error) return { events: [], available: false };
    return { events: data ?? [], available: true };
  } catch {
    return { events: [], available: false };
  }
}
