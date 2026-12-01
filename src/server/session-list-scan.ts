/**
 * Server-side scans behind the paged session/candidate tables. Reads slim list
 * columns in chunks (never the CV text or the full AI report) and reports when a
 * scan hit the cap so the UI can say so instead of silently dropping rows.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Context } from "./context";
import { expireNestedSession, expireSessionsIfStale } from "@/lib/session-link-server";
import { compactListCandidate, compactListSession } from "@/lib/list-row-compact";
import { LIST_SCAN_CAP, chunkIds, scanAll } from "@/lib/list-paging";

type Db = Context["supabase"];

export type ScannedRows = {
  candidates: any[];
  walkInSessions: any[];
  truncated: boolean;
};

async function scanByInterviews(
  interviewIds: string[],
  build: (ids: string[]) => any,
): Promise<{ rows: any[]; truncated: boolean }> {
  const rows: any[] = [];
  let truncated = false;
  for (const ids of chunkIds(interviewIds)) {
    const remaining = LIST_SCAN_CAP - rows.length;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const res = await scanAll<any>(() => build(ids), remaining);
    rows.push(...res.rows);
    if (res.truncated) truncated = true;
  }
  return { rows, truncated };
}

/**
 * Candidates (+ their linked session) and walk-in sessions for a set of interviews,
 * newest first, compacted for lists, with stale sessions lazily expired.
 */
export async function scanCandidateAndWalkInRows(
  supabase: Db,
  opts: {
    interviewIds: string[];
    candidateSelect: string;
    walkInSelect: string;
    /** Interview-scoped tab hides archived data; All Sessions historically did not. */
    excludeArchived: boolean;
  },
): Promise<ScannedRows> {
  if (opts.interviewIds.length === 0) return { candidates: [], walkInSessions: [], truncated: false };

  const [cands, walks] = await Promise.all([
    scanByInterviews(opts.interviewIds, (ids) =>
      supabase
        .from("candidates")
        .select(opts.candidateSelect)
        .in("interviewId", ids)
        .order("createdAt", { ascending: false })
        .order("id", { ascending: false }),
    ),
    scanByInterviews(opts.interviewIds, (ids) => {
      let q = supabase
        .from("sessions")
        .select(opts.walkInSelect)
        .in("interviewId", ids)
        // Earlier attempts of invited candidates (retakes / new links) are not walk-ins.
        .is("candidateId", null);
      if (opts.excludeArchived) q = q.is("dataArchivedAt", null);
      return q.order("createdAt", { ascending: false }).order("id", { ascending: false });
    }),
  ]);

  let candidates = cands.rows;
  if (opts.excludeArchived) {
    candidates = candidates.filter((c: any) => !c.session?.dataArchivedAt);
  }
  // Legacy rows: a session linked only through candidates.sessionId is not a walk-in.
  // Done here (not as a `not.in` URL filter) so it scales past a few hundred ids.
  const linked = new Set(cands.rows.map((c: any) => c.sessionId).filter(Boolean));
  const walkIns = walks.rows.filter((s: any) => !linked.has(s.id));

  const compactCandidates = candidates.map((c: any) => compactListCandidate(c));
  const compactWalkIns = walkIns.map((s: any) => compactListSession(s));

  const [expiredCandidates, expiredWalkIns] = await Promise.all([
    Promise.all(compactCandidates.map((row: any) => expireNestedSession(row))),
    expireSessionsIfStale(compactWalkIns),
  ]);
  return {
    candidates: expiredCandidates,
    walkInSessions: expiredWalkIns,
    truncated: cands.truncated || walks.truncated,
  };
}

export type RoundMeta = {
  r2CandidateIds: string[];
  r2ByCandidateId: Record<
    string,
    { id: string; status: string; reportStatus: string; scheduledAt: string | null; durationMin: number | null; attempts: number }
  >;
  truncated: boolean;
};

/** Latest Round 2 per candidate for the given projects (chunked, no 1000-row cap). */
export async function loadRoundMeta(supabase: Db, projectIds: string[]): Promise<RoundMeta> {
  const r2ByCandidateId: RoundMeta["r2ByCandidateId"] = {};
  let truncated = false;
  for (const ids of chunkIds(projectIds)) {
    const res = await scanAll<any>(
      () =>
        supabase
          .from("round_two_interviews")
          .select('id, "candidateId", status, "reportStatus", "scheduledAt", "durationMin", "createdAt"')
          .in("projectId", ids)
          .order("createdAt", { ascending: false })
          .order("id", { ascending: false }),
      20_000,
    );
    if (res.truncated) truncated = true;
    for (const r of res.rows) {
      const cid = r.candidateId as string;
      if (!cid) continue;
      if (r2ByCandidateId[cid]) {
        // Older attempt (rescheduled): count it, keep showing the newest.
        r2ByCandidateId[cid].attempts += 1;
        continue;
      }
      r2ByCandidateId[cid] = {
        id: r.id as string,
        status: r.status as string,
        reportStatus: (r.reportStatus as string | null) ?? "none",
        scheduledAt: (r.scheduledAt as string | null) ?? null,
        durationMin: (r.durationMin as number | null) ?? null,
        attempts: 1,
      };
    }
  }
  return { r2CandidateIds: Object.keys(r2ByCandidateId), r2ByCandidateId, truncated };
}
