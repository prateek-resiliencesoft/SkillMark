/**
 * Interview → Sessions tab rows (candidate-manager): row shape, status, filters and
 * sort shared by the server (candidate.list paging) and the table UI.
 * Keep this file free of React / browser-only code.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { listDurationSeconds } from "@/lib/session-activity";
import { isLinkExpired } from "@/lib/session-link";
import { getSessionOverallScore } from "@/lib/session-score";
import { decisionDisplay, round1Display, round2Display, type Round2Meta } from "@/lib/session-status-display";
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
  /** Latest Round 2 attempt (projectRoundMeta), null when none. */
  round2?: (Round2Meta & { id: string }) | null;
  hasResume?: boolean;
};

export type WalkInRow = {
  type: "walkin";
  id: string;
  email: string | null;
  name: string | null;
  session: any;
};

export type UnifiedRow = CandidateRow | WalkInRow;

export type SortKey =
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
  | "decision"
  | "round2"
  | "link"
  | "created";

export type SortDir = "asc" | "desc";

export function getTimeRangeCutoff(value: string): Date | null {
  const now = Date.now();
  const ms: Record<string, number> = {
    "1d": 24 * 60 * 60 * 1000,
    "3d": 3 * 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "14d": 14 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000,
    "90d": 90 * 24 * 60 * 60 * 1000,
  };
  if (!ms[value]) return null;
  return new Date(now - ms[value]);
}


export function getSessionStatus(row: UnifiedRow): string {
  const session = row.session;
  if (!session) return "Not Started";
  return session.status;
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

export function isFormApplicant(row: UnifiedRow): boolean {
  if (row.type !== "candidate") return false;
  const n = (row.notes ?? "").toLowerCase();
  return n.includes("applied via") || n.includes("hosted form");
}

export function hasResume(row: UnifiedRow): boolean {
  if (row.type !== "candidate") return false;
  return !!row.hasResume || isFormApplicant(row);
}

export function getSourceLabel(row: UnifiedRow): "Walk-in" | "Form" | "Invited" {
  if (row.type === "walkin") return "Walk-in";
  if (isFormApplicant(row)) return "Form";
  return "Invited";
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

export function getSortValue(row: UnifiedRow, key: SortKey): string | number {
  const c = getCandidateField(row);
  switch (key) {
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
      return getSourceLabel(row);
    case "status":
      return getSessionStatus(row);
    case "decision":
      return row.type === "candidate" ? (decisionDisplay(row.decisionStatus, isRound1Finished(row))?.label ?? "") : "";
    case "round2":
      return row.type === "candidate" ? (row.round2?.status ?? "") : "";
    case "link":
      return row.type === "candidate" && row.expiresAt
        ? new Date(row.expiresAt).getTime()
        : Number.MAX_SAFE_INTEGER;
  }
}

/** Round 1 is over and its result can be reviewed. */
export function isRound1Finished(row: UnifiedRow): boolean {
  const s = getSessionStatus(row);
  return s === "COMPLETED" || s === "DISQUALIFIED";
}

export function round1For(row: UnifiedRow) {
  return round1Display(row.session, {
    linkExpired: row.type === "candidate" && isLinkExpired({ session: row.session, expiresAt: row.expiresAt }),
  });
}

export function decisionFor(row: UnifiedRow) {
  return row.type === "candidate" ? decisionDisplay(row.decisionStatus, isRound1Finished(row)) : null;
}

export function round2For(row: UnifiedRow) {
  if (row.type !== "candidate") return null;
  return round2Display(row.round2, row.decisionStatus === "approved");
}

export const INTERVIEW_SESSIONS_SORT_KEYS = [
  "name", "email", "phone", "gender", "birthday", "education", "school", "major", "gradYear",
  "experience", "notes", "score", "duration", "started", "finished", "source", "status", "decision",
  "round2", "link", "created",
] as const;

export const INTERVIEW_SESSIONS_STATUS_FILTERS = [
  "ALL", "EXPIRED", "NOT_STARTED", "IN_PROGRESS", "COMPLETED", "ABANDONED", "DISQUALIFIED",
] as const;

export const INTERVIEW_SESSIONS_DECISION_FILTERS = [
  "ALL", "NEEDS_REVIEW", "approved", "rejected", "followup_sent", "put_aside", "none",
] as const;

/** Raw candidate.list candidate row → table row. */
export function toInterviewCandidateRow(c: any, round2: CandidateRow["round2"] = null): CandidateRow {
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
    decisionStatus: (c as { decisionStatus?: string | null }).decisionStatus ?? "none",
    session: c.session,
    createdAt: c.createdAt,
    round2,
    hasResume: !!c.hasResume,
  };
}

export function toInterviewWalkInRow(s: any): WalkInRow {
  return { type: "walkin" as const, id: s.id, email: s.participantEmail, name: s.participantName, session: s };
}

export type InterviewSessionsQuery = {
  search?: string;
  status?: string;
  decision?: string;
  /** ISO lower bound for the time-range filter. */
  since?: string | null;
  sortKey?: SortKey | null;
  sortDir?: SortDir;
};

export function filterAndSortInterviewSessions(allRows: UnifiedRow[], q: InterviewSessionsQuery): UnifiedRow[] {
  let result = allRows;
  const search = (q.search ?? "").trim().toLowerCase();
  if (search) {
    result = result.filter(
      (row) =>
        (row.email?.toLowerCase().includes(search) ?? false) ||
        (row.name?.toLowerCase().includes(search) ?? false),
    );
  }

  const statusFilter = q.status ?? "ALL";
  if (statusFilter !== "ALL") {
    result = result.filter((row) => {
      const s = getSessionStatus(row);
      if (statusFilter === "EXPIRED") {
        return row.type === "candidate" && isLinkExpired({ session: row.session, expiresAt: row.expiresAt });
      }
      if (statusFilter === "NOT_STARTED") return s === "Not Started";
      return s === statusFilter;
    });
  }

  const decisionFilter = q.decision ?? "ALL";
  if (decisionFilter !== "ALL") {
    result = result.filter((row) => {
      if (row.type !== "candidate") return false;
      if (decisionFilter === "NEEDS_REVIEW") return decisionFor(row)?.label === "Needs review";
      return row.decisionStatus === decisionFilter;
    });
  }

  if (q.since) {
    const cutoff = new Date(q.since);
    if (!Number.isNaN(cutoff.getTime())) {
      result = result.filter((row) => {
        const started = getStartDate(row);
        if (!started) return false;
        return new Date(started) >= cutoff;
      });
    }
  }

  const sortKey = q.sortKey;
  if (sortKey) {
    const dir = q.sortDir ?? "desc";
    result = result
      .map((row) => ({ row, v: getSortValue(row, sortKey) }))
      .sort((a, b) => compareSortValues(a.v, b.v, dir))
      .map((x) => x.row);
  }
  return result;
}
