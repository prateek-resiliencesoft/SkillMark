/**
 * Superadmin Error Logs: loads error rows for a time range, joins them to
 * session → interview → project → organization and candidate, then hands the
 * rows to the pure report builder in src/lib/error-log-report.ts.
 */
import { buildErrorLogReport, type ErrorLogFilters, type ErrorLogReport, type ErrorLogRow, type GroupStatus, type GroupStatusRow } from "@/lib/error-log-report";
import { FLOW_LABELS, type AiFlow } from "@/lib/ai/graph/types";
import { errorSignature, inferAiErrorFields, type ErrorCategory, type ErrorSeverity } from "@/lib/session-error-log";
import type { Context } from "./context";

type Db = Context["supabase"];

/** Upper bound on rows scanned per request. The UI tells the user when it is hit. */
export const MAX_ERROR_ROWS = 20_000;
const PAGE = 1000;
const IN_CHUNK = 200;

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Fetch error rows in the range, oldest first, up to MAX_ERROR_ROWS. */
async function fetchErrorRows(db: Db, from: string, to: string): Promise<{ rows: Record<string, unknown>[]; truncated: boolean }> {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db
      .from("session_error_logs")
      .select("id, sessionId, createdAt, category, severity, source, message, status, code, signature")
      .gte("createdAt", from)
      .lt("createdAt", to)
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as Record<string, unknown>[];
    rows.push(...batch);
    if (rows.length >= MAX_ERROR_ROWS) return { rows: rows.slice(0, MAX_ERROR_ROWS), truncated: true };
    if (batch.length < PAGE) return { rows, truncated: false };
  }
}

/** Look up rows by id in chunks; returns id → row. Selects "*" because the table name is dynamic. */
async function lookup(db: Db, table: string, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const part of chunks(ids, IN_CHUNK)) {
    const { data } = await db.from(table).select("*").in("id", part);
    for (const r of (data ?? []) as Record<string, unknown>[]) map.set(r.id as string, r);
  }
  return map;
}

/**
 * Failed AI runs that have no interview session behind them (Round 2 plan, copilot,
 * report, assistant, org-level flows). They live in ai_runs, so without this they
 * show on AI usage but never on the Error Logs page. Session-scoped runs are skipped:
 * those failures are already written to session_error_logs.
 */
async function loadAiRunErrorRows(db: Db, from: string, to: string): Promise<{ rows: ErrorLogRow[]; truncated: boolean }> {
  const raw: Record<string, unknown>[] = [];
  let truncated = false;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db
      .from("ai_runs")
      .select('id, "organizationId", flow, "subjectType", "subjectId", error, "startedAt"')
      .eq("status", "error")
      .or('subjectType.is.null,subjectType.neq.session')
      .gte("startedAt", from)
      .lt("startedAt", to)
      .order("startedAt", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    // ai_runs may be missing on very old databases (migration 47): Error Logs still works without it.
    if (error) return { rows: [], truncated: false };
    const batch = (data ?? []) as Record<string, unknown>[];
    raw.push(...batch);
    if (raw.length >= MAX_ERROR_ROWS) {
      raw.length = MAX_ERROR_ROWS;
      truncated = true;
      break;
    }
    if (batch.length < PAGE) break;
  }

  const roundTwoIds = Array.from(new Set(raw.filter((r) => r.subjectType === "round_two" && r.subjectId).map((r) => r.subjectId as string)));
  const roundTwos = await lookup(db, "round_two_interviews", roundTwoIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)));
  const candidates = await lookup(db, "candidates", Array.from(new Set([...roundTwos.values()].map((r) => r.candidateId as string).filter(Boolean))));
  const orgIds = Array.from(
    new Set([
      ...raw.map((r) => r.organizationId as string | null).filter((x): x is string => !!x),
      ...[...roundTwos.values()].map((r) => r.organizationId as string).filter(Boolean),
    ]),
  );
  const orgs = await lookup(db, "organizations", orgIds);

  const rows: ErrorLogRow[] = raw.map((r) => {
    const flow = String(r.flow ?? "");
    const f = inferAiErrorFields(flow, String(r.error ?? ""), "ai_runs");
    const isRoundTwo = r.subjectType === "round_two" && !!r.subjectId;
    const rt = isRoundTwo ? roundTwos.get(r.subjectId as string) : undefined;
    const orgId = (r.organizationId as string | null) ?? (rt?.organizationId as string | undefined) ?? null;
    const cand = rt?.candidateId ? candidates.get(rt.candidateId as string) : undefined;
    return {
      id: `ai_run:${r.id as string}`,
      // No session: key by subject so "interview sessions" and candidate counts stay distinct per Round 2.
      sessionId: r.subjectType && r.subjectId ? `${r.subjectType as string}:${r.subjectId as string}` : `ai_run:${r.id as string}`,
      createdAt: r.startedAt as string,
      category: f.category,
      severity: f.severity,
      source: f.source,
      message: f.message,
      status: f.status,
      code: f.code,
      signature: f.signature,
      subjectKind: isRoundTwo ? "round_two" : "ai",
      organizationId: orgId,
      organizationName: orgId ? ((orgs.get(orgId)?.name as string | undefined) ?? null) : null,
      candidateId: (rt?.candidateId as string | undefined) ?? null,
      candidateName: (cand?.name as string | undefined) ?? null,
      interviewId: null,
      interviewTitle: (rt?.title as string | undefined) ?? FLOW_LABELS[flow as AiFlow] ?? flow,
    };
  });
  return { rows, truncated };
}

/** Joined error rows for the range. Missing parents stay null (deleted orgs/sessions still show their errors). */
export async function loadErrorRows(db: Db, from: string, to: string): Promise<{ rows: ErrorLogRow[]; truncated: boolean }> {
  const { rows: raw, truncated: sessionTruncated } = await fetchErrorRows(db, from, to);
  const sessionIds = Array.from(new Set(raw.map((r) => r.sessionId as string).filter(Boolean)));

  const sessions = new Map<string, Record<string, unknown>>();
  const candidatesBySession = new Map<string, { id: string; name: string | null }>();
  for (const part of chunks(sessionIds, IN_CHUNK)) {
    const { data: sess } = await db
      .from("sessions")
      .select("id, interviewId, candidateId, participantName")
      .in("id", part);
    for (const s of (sess ?? []) as Record<string, unknown>[]) sessions.set(s.id as string, s);
    const { data: cands } = await db.from("candidates").select("id, name, sessionId").in("sessionId", part);
    for (const c of (cands ?? []) as Record<string, unknown>[]) {
      candidatesBySession.set(c.sessionId as string, { id: c.id as string, name: (c.name as string) ?? null });
    }
  }

  const interviewIds = Array.from(new Set([...sessions.values()].map((s) => s.interviewId as string).filter(Boolean)));
  const interviews = await lookup(db, "interviews", interviewIds);
  const projectIds = Array.from(new Set([...interviews.values()].map((i) => i.projectId as string).filter(Boolean)));
  const projects = await lookup(db, "projects", projectIds);
  const orgIds = Array.from(new Set([...projects.values()].map((p) => p.organizationId as string).filter(Boolean)));
  const orgs = await lookup(db, "organizations", orgIds);

  const rows: ErrorLogRow[] = raw.map((r) => {
    const sessionId = r.sessionId as string;
    const session = sessions.get(sessionId);
    const interviewId = (session?.interviewId as string | undefined) ?? null;
    const interview = interviewId ? interviews.get(interviewId) : undefined;
    const project = interview?.projectId ? projects.get(interview.projectId as string) : undefined;
    const orgId = (project?.organizationId as string | undefined) ?? null;
    const candidate = candidatesBySession.get(sessionId);
    const candidateName = candidate?.name ?? (session?.participantName as string | null | undefined) ?? null;
    return {
      id: r.id as string,
      sessionId,
      createdAt: r.createdAt as string,
      category: r.category as ErrorCategory,
      severity: r.severity as ErrorSeverity,
      source: r.source as string,
      message: r.message as string,
      status: (r.status as number | null) ?? null,
      code: (r.code as string | null) ?? null,
      signature: (r.signature as string | null) ?? errorSignature({ category: r.category as string, source: r.source as string, message: r.message as string }),
      organizationId: orgId,
      organizationName: orgId ? ((orgs.get(orgId)?.name as string | undefined) ?? null) : null,
      candidateId: candidate?.id ?? (session?.candidateId as string | null | undefined) ?? null,
      candidateName: candidateName || null,
      interviewId,
      interviewTitle: (interview?.title as string | undefined) ?? null,
    };
  });
  const ai = await loadAiRunErrorRows(db, from, to);
  const all = [...rows, ...ai.rows].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return { rows: all, truncated: sessionTruncated || ai.truncated };
}

/** Acknowledge / resolve state for the given group signatures. */
export async function loadGroupStatuses(db: Db, signatures: string[]): Promise<Map<string, GroupStatusRow>> {
  const map = new Map<string, GroupStatusRow>();
  for (const part of chunks(signatures, IN_CHUNK)) {
    const { data, error } = await db
      .from("error_log_groups")
      .select("signature, status, note, updatedAt")
      .in("signature", part);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      map.set(r.signature as string, {
        status: r.status as GroupStatus,
        note: (r.note as string | null) ?? null,
        updatedAt: (r.updatedAt as string | null) ?? null,
      });
    }
  }
  return map;
}

export async function loadErrorLogReport(
  db: Db,
  input: { from: string; to: string; filters: ErrorLogFilters; page: number; pageSize: number },
): Promise<ErrorLogReport> {
  const { rows, truncated } = await loadErrorRows(db, input.from, input.to);
  const signatures = Array.from(new Set(rows.map((r) => r.signature || errorSignature(r))));
  const statuses = await loadGroupStatuses(db, signatures);
  return buildErrorLogReport(rows, {
    from: input.from,
    to: input.to,
    filters: input.filters,
    statuses,
    page: input.page,
    pageSize: input.pageSize,
    truncated,
  });
}

export async function setErrorGroupStatus(
  db: Db,
  input: { signature: string; status: GroupStatus; note: string | null; actorId: string },
): Promise<GroupStatusRow> {
  const now = new Date().toISOString();
  const { error } = await db.from("error_log_groups").upsert(
    {
      signature: input.signature,
      status: input.status,
      note: input.note,
      updatedBy: input.actorId,
      updatedAt: now,
      resolvedAt: input.status === "resolved" ? now : null,
    },
    { onConflict: "signature" },
  );
  if (error) throw new Error(error.message);
  return { status: input.status, note: input.note, updatedAt: now };
}
