/**
 * Interviews list (/interviews): search, filters and sort shared by the server
 * (interview.list paging) and the page. Keep free of React / browser-only code.
 */
import { compareSortValues } from "@/lib/list-paging";
import { interviewMatchesRound, type RoundFilterValue } from "@/lib/round-two/round-filter";

export const INTERVIEW_LIST_SORT_KEYS = ["title", "status", "channels", "questions", "sessions", "date"] as const;
export type InterviewListSortKey = (typeof INTERVIEW_LIST_SORT_KEYS)[number];

export type InterviewListRow = {
  id: string;
  title: string;
  description?: string | null;
  publicSlug?: string | null;
  isActive?: boolean | null;
  requireInvite?: boolean | null;
  chatEnabled?: boolean | null;
  voiceEnabled?: boolean | null;
  videoEnabled?: boolean | null;
  createdAt: string | Date;
  _count: { questions: number; sessions: number };
};

export type InterviewListQuery = {
  search?: string;
  /** "SHAREABLE" | "INVITE_ONLY" | "ALL" */
  status?: string;
  since?: string | null;
  round?: RoundFilterValue;
  sortKey?: InterviewListSortKey | null;
  sortDir?: "asc" | "desc";
};

export function interviewHasLink(iv: Pick<InterviewListRow, "publicSlug" | "isActive" | "requireInvite">): boolean {
  return !!(iv.publicSlug && iv.isActive && !iv.requireInvite);
}

function channels(iv: InterviewListRow): string {
  return [iv.chatEnabled && "C", iv.voiceEnabled && "V", iv.videoEnabled && "R"].filter(Boolean).join("");
}

function sortValue(iv: InterviewListRow, key: InterviewListSortKey): string | number {
  switch (key) {
    case "title":
      return iv.title.toLowerCase();
    case "status":
      return interviewHasLink(iv) ? 1 : 0;
    case "channels":
      return channels(iv);
    case "questions":
      return iv._count.questions;
    case "sessions":
      return iv._count.sessions;
    case "date":
      return new Date(iv.createdAt).getTime();
  }
}

export function filterAndSortInterviews<T extends InterviewListRow>(
  rows: T[],
  q: InterviewListQuery,
  r2InterviewIds: ReadonlySet<string>,
): T[] {
  let result = rows;
  const search = (q.search ?? "").trim().toLowerCase();
  if (search) {
    result = result.filter(
      (iv) => iv.title.toLowerCase().includes(search) || (iv.description ?? "").toLowerCase().includes(search),
    );
  }
  const status = q.status ?? "ALL";
  if (status !== "ALL") {
    result = result.filter((iv) => (status === "SHAREABLE" ? interviewHasLink(iv) : !interviewHasLink(iv)));
  }
  if (q.since) {
    const cutoff = new Date(q.since).getTime();
    if (!Number.isNaN(cutoff)) result = result.filter((iv) => new Date(iv.createdAt).getTime() >= cutoff);
  }
  const round = q.round ?? "ALL";
  if (round !== "ALL") {
    result = result.filter((iv) =>
      interviewMatchesRound({ id: iv.id, sessionCount: iv._count?.sessions ?? 0 }, round, r2InterviewIds),
    );
  }
  if (q.sortKey) {
    const key = q.sortKey;
    const dir = q.sortDir ?? "desc";
    result = result
      .map((iv) => ({ iv, v: sortValue(iv, key) }))
      .sort((a, b) => compareSortValues(a.v, b.v, dir))
      .map((x) => x.iv);
  }
  return result;
}
