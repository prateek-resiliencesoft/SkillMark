/**
 * All Sessions (/sessions) rows: one shared definition of the row shape, status,
 * search, filters and sort — used by the server (candidate.listAll paging) and by
 * the page for rendering. Keep this file free of React / browser-only code.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { latestTimestamp, timeRangeCutoff } from "@/lib/time-range";
import { listDurationSeconds } from "@/lib/session-activity";
import { getSessionOverallScore } from "@/lib/session-score";
import { formatSessionStatusLabel } from "@/lib/preflight";
import { cleanInterviewTitle } from "@/lib/documents/candidate-name";
import { resolveJobRole } from "@/lib/job-role";
import { decisionStatusLabel } from "@/lib/candidate-decision";
import { leftFollowupState } from "@/lib/left-followup";
import { isLinkExpired } from "@/lib/session-link";
import { candidateMatchesRound, type RoundFilterValue } from "@/lib/round-two/round-filter";
import { compareSortValues } from "@/lib/list-paging";

export type CandidateRow = {
  type: "candidate";
  id: string;
  email: string | null;
  name: string;
  phone: string | null;
  gender: string | null;
  birthday: string | null;
  education: string | null;
  school: string | null;
  major: string | null;
  graduationYear: number | null;
  workExperience: string | null;
  notes: string | null;
  inviteToken: string | null;
  expiresAt: string | null;
  followupSentAt: string | null;
  followupSentToken: string | null;
  followupError: string | null;
  decisionStatus: string | null;
  session: any;
  createdAt: string;
  interviewTitle: string;
  interviewId: string;
  jobRole: string;
};

export type WalkInRow = {
  type: "walkin";
  id: string;
  email: string | null;
  name: string | null;
  session: any;
  interviewTitle: string;
  interviewId: string;
  jobRole: string;
};

export type UnifiedRow = CandidateRow | WalkInRow;

export type SortKey =
  | "interview"
  | "role"
  | "name"
  | "email"
  | "phone"
  | "gender"
  | "birthday"
  | "education"
  | "school"
  | "major"
  | "gradYear"
  | "experience"
  | "notes"
  | "score"
  | "duration"
  | "started"
  | "finished"
  | "source"
  | "status"
  | "round"
  | "decision"
  | "link"
  | "followup"
  | "created"
  /** Default: newest activity first (session start, else when the row was created). */
  | "recent";

export type SortDir = "asc" | "desc";

export function getTimeRangeCutoff(value: string): Date | null {
  return timeRangeCutoff(value);
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

export function getSessionStatus(row: UnifiedRow): string {
  const session = row.session;
  if (!session) return "Not Started";
  return session.status;
}

/** Media-review / recruiter outcome for list badges + filters. */
export function getReviewOutcome(
  row: UnifiedRow,
): "approved" | "rejected" | "put_aside" | "followup_sent" | null {
  const decision = row.type === "candidate" ? row.decisionStatus : null;
  const media = (row.session as { mediaReviewStatus?: string | null } | null)?.mediaReviewStatus ?? null;

  if (decision === "approved" || media === "approved") return "approved";
  if (decision === "rejected" || media === "declined") return "rejected";
  if (media === "set_aside") return "put_aside";
  if (decision === "followup_sent") return "followup_sent";
  return null;
}

export function reviewOutcomeLabel(
  kind: ReturnType<typeof getReviewOutcome>,
  isZh: boolean,
): string {
  switch (kind) {
    case "approved":
      return isZh ? "第1轮 已通过" : "R1 Approved";
    case "rejected":
      return isZh ? "第1轮 已拒绝" : "R1 Rejected";
    case "put_aside":
      return isZh ? "第1轮 暂存" : "R1 Put aside";
    case "followup_sent":
      return decisionStatusLabel("followup_sent");
    default:
      return "";
  }
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds) return "-";
  if (seconds < 60) return `${seconds}s`;
  return `${Math.round(seconds / 60)}m`;
}

export function formatDate(date: string | null | undefined): string {
  if (!date) return "-";
  return new Date(date).toLocaleString(undefined, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getStartDate(row: UnifiedRow): string | null {
  const s = row.session;
  if (!s) return null;
  return s.startedAt ?? s.createdAt ?? null;
}

export function getCandidateField(row: UnifiedRow): CandidateRow | null {
  return row.type === "candidate" ? (row as CandidateRow) : null;
}

export function isRowLinkExpired(row: UnifiedRow): boolean {
  const c = getCandidateField(row);
  return !!c && isLinkExpired({ session: row.session, expiresAt: c.expiresAt });
}

export function rowFollowup(row: UnifiedRow) {
  return leftFollowupState(getCandidateField(row), row.session);
}

export function getSessionScore(row: UnifiedRow): number | null {
  const session = row.session;
  if (!session?.insights) return null;
  return getSessionOverallScore(
    session.insights as {
      questionEvaluations?: { score: number }[];
      criteriaEvaluations?: { score: number }[];
    },
  );
}

export function rowHasRound2(row: UnifiedRow, r2Ids: Set<string>): boolean {
  return row.type === "candidate" && r2Ids.has(row.id);
}

export function formatRoundExport(
  row: UnifiedRow,
  r2Ids: Set<string>,
  isZh: boolean,
): string {
  const parts = [isZh ? "第1轮" : "Round 1"];
  if (rowHasRound2(row, r2Ids)) parts.push(isZh ? "第2轮" : "Round 2");
  return parts.join(isZh ? "、" : " · ");
}

export function getSortValue(
  row: UnifiedRow,
  key: SortKey,
  r2Ids?: Set<string>,
): string | number {
  const c = getCandidateField(row);
  switch (key) {
    case "interview":
      return row.interviewTitle.toLowerCase();
    case "role":
      return row.jobRole.toLowerCase();
    case "name":
      return (row.name ?? "").toLowerCase();
    case "email":
      return (row.email ?? "").toLowerCase();
    case "phone":
      return (c?.phone ?? "").toLowerCase();
    case "gender":
      return (c?.gender ?? "").toLowerCase();
    case "birthday":
      return c?.birthday ?? "";
    case "education":
      return (c?.education ?? "").toLowerCase();
    case "school":
      return (c?.school ?? "").toLowerCase();
    case "major":
      return (c?.major ?? "").toLowerCase();
    case "gradYear":
      return c?.graduationYear ?? -1;
    case "experience":
      return (c?.workExperience ?? "").toLowerCase();
    case "notes":
      return (c?.notes ?? "").toLowerCase();
    case "created":
      return c?.createdAt ? new Date(c.createdAt).getTime() : -1;
    case "recent":
      return latestTimestamp(row.session?.interviewBeganAt, getStartDate(row), c?.createdAt, row.session?.createdAt);
    case "score":
      return getSessionScore(row) ?? -1;
    case "duration":
      return listDurationSeconds(row.session) ?? -1;
    case "started":
      return getStartDate(row) ? new Date(getStartDate(row)!).getTime() : -1;
    case "finished":
      return row.session?.completedAt
        ? new Date(row.session.completedAt).getTime()
        : -1;
    case "source":
      return row.type === "walkin" ? "Walk-in" : "Invited";
    case "status":
      return getSessionStatus(row);
    case "round":
      return rowHasRound2(row, r2Ids ?? new Set()) ? 2 : 1;
    case "decision":
      return getReviewOutcome(row) ?? "";
    case "followup": {
      const f = rowFollowup(row);
      return !f.relevant ? 0 : f.sent ? 2 : 1;
    }
    case "link":
      // Expired links first (ascending), then by how soon the live ones lapse.
      return c?.expiresAt ? new Date(c.expiresAt).getTime() : Number.MAX_SAFE_INTEGER;
  }
}

export const ALL_SESSIONS_SORT_KEYS = [
  "interview", "role", "name", "email", "phone", "gender", "birthday", "education", "school", "major",
  "gradYear", "experience", "notes", "score", "duration", "started", "finished", "source", "status",
  "round", "decision", "link", "followup", "created", "recent",
] as const;

export const ALL_SESSIONS_STATUS_FILTERS = [
  "ALL", "EXPIRED", "FOLLOWUP_SENT", "FOLLOWUP_NOT_SENT", "APPROVED", "REJECTED", "PUT_ASIDE",
  "DECISION_FOLLOWUP", "PENDING_REVIEW", "NOT_STARTED", "ABANDONED", "IN_PROGRESS", "COMPLETED",
  "DISQUALIFIED",
] as const;

function jobRoleOf(interview: any): string {
  return (
    resolveJobRole({
      jobRole: interview?.jobRole,
      title: cleanInterviewTitle(interview?.title) || interview?.title,
      objective: interview?.objective,
    }) ?? "\u2014"
  );
}

/** Raw candidate.listAll candidate row → table row. */
export function toCandidateRow(c: any): CandidateRow {
  return {
    type: "candidate" as const,
    id: c.id,
    email: c.email,
    name: c.name,
    phone: c.phone,
    gender: c.gender ?? null,
    birthday: c.birthday ?? null,
    education: c.education ?? null,
    school: c.school ?? null,
    major: c.major ?? null,
    graduationYear: c.graduationYear ?? null,
    workExperience: c.workExperience ?? null,
    notes: c.notes ?? null,
    inviteToken: c.inviteToken,
    expiresAt: c.expiresAt ?? null,
    followupSentAt: c.followupSentAt ?? null,
    followupSentToken: c.followupSentToken ?? null,
    followupError: c.followupError ?? null,
    decisionStatus: (c.decisionStatus as string | null) ?? "none",
    session: c.session,
    createdAt: c.createdAt,
    interviewTitle: cleanInterviewTitle(c.interview?.title) || "-",
    interviewId: c.interview?.id ?? c.interviewId,
    jobRole: jobRoleOf(c.interview),
  };
}

/** Raw walk-in session row → table row. */
export function toWalkInRow(s: any): WalkInRow {
  return {
    type: "walkin" as const,
    id: s.id,
    email: s.participantEmail,
    name: s.participantName,
    session: s,
    interviewTitle: cleanInterviewTitle(s.interview?.title) || "-",
    interviewId: s.interview?.id ?? s.interviewId,
    jobRole: jobRoleOf(s.interview),
  };
}

export type AllSessionsQuery = {
  search?: string;
  status?: string;
  /** ISO lower bound computed in the browser's time zone (time-range filter). */
  since?: string | null;
  /** "today" also counts invites created today that haven't started. */
  sinceIncludesCreated?: boolean;
  round?: RoundFilterValue;
  sortKey?: SortKey | null;
  sortDir?: SortDir;
};

export function filterAndSortAllSessions(
  allRows: UnifiedRow[],
  q: AllSessionsQuery,
  r2CandidateIds: ReadonlySet<string>,
): UnifiedRow[] {
  let result = allRows;
  const search = (q.search ?? "").trim().toLowerCase();
  if (search) {
    result = result.filter(
      (row) =>
        (row.email?.toLowerCase().includes(search) ?? false) ||
        (row.name?.toLowerCase().includes(search) ?? false) ||
        row.interviewTitle.toLowerCase().includes(search) ||
        row.jobRole.toLowerCase().includes(search),
    );
  }

  const statusFilter = q.status ?? "ALL";
  if (statusFilter !== "ALL") {
    result = result.filter((row) => {
      const s = getSessionStatus(row);
      // Filter on the displayed label: quiet pre-flight sessions read "Not Started" (never abandoned).
      const label = formatSessionStatusLabel(row.session);
      const review = getReviewOutcome(row);
      if (statusFilter === "EXPIRED") return isRowLinkExpired(row);
      if (statusFilter === "FOLLOWUP_SENT") return rowFollowup(row).sent;
      if (statusFilter === "FOLLOWUP_NOT_SENT") {
        const f = rowFollowup(row);
        return f.relevant && !f.sent;
      }
      if (statusFilter === "APPROVED") return review === "approved";
      if (statusFilter === "REJECTED") return review === "rejected";
      if (statusFilter === "PUT_ASIDE") return review === "put_aside";
      if (statusFilter === "DECISION_FOLLOWUP") return review === "followup_sent";
      if (statusFilter === "PENDING_REVIEW") {
        return (
          s === "COMPLETED" &&
          review === null &&
          !(row.session as { mediaClearedAt?: string | null } | null)?.mediaClearedAt
        );
      }
      if (statusFilter === "NOT_STARTED") return label === "Not Started";
      if (statusFilter === "ABANDONED") return label === "Abandoned";
      if (statusFilter === "IN_PROGRESS") return s === "IN_PROGRESS" && label !== "Not Started";
      return s === statusFilter;
    });
  }

  if (q.since) {
    const cutoff = new Date(q.since);
    if (!Number.isNaN(cutoff.getTime())) {
      result = result.filter((row) => {
        const started =
          getStartDate(row) ?? (q.sinceIncludesCreated ? getCandidateField(row)?.createdAt ?? null : null);
        if (!started) return false;
        return new Date(started) >= cutoff;
      });
    }
  }

  const round = q.round ?? "ALL";
  if (round !== "ALL") {
    result = result.filter((row) =>
      candidateMatchesRound({ id: row.id, hasSession: !!row.session }, round, r2CandidateIds),
    );
  }

  const sortKey = q.sortKey;
  if (sortKey) {
    const r2 = r2CandidateIds as Set<string>;
    const dir = q.sortDir ?? "desc";
    result = result
      .map((row) => ({ row, v: getSortValue(row, sortKey, r2) }))
      .sort((a, b) => compareSortValues(a.v, b.v, dir))
      .map((x) => x.row);
  }
  return result;
}
