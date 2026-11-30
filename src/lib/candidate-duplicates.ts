/**
 * Duplicate candidate detection (pure helpers). A candidate is a duplicate when another
 * candidate in the same organization has the same email (case/space-insensitive) or the
 * same phone number (digits only, last 10).
 */

export function normalizeCandidateEmail(email: string | null | undefined): string | null {
  const e = (email ?? "").trim().toLowerCase();
  return e && e.includes("@") ? e : null;
}

/** Digits only, last 10 (drops country code / formatting). Null when too short to be a phone. */
export function normalizeCandidatePhone(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 7 ? d.slice(-10) : null;
}

export interface DuplicateMatch {
  candidateId: string;
  name: string;
  email: string | null;
  phone: string | null;
  interviewId: string;
  interviewTitle: string | null;
  batchId: string | null;
  matchedOn: "email" | "phone";
  /** Same interview or same batch: the person is already in this list. */
  sameList: boolean;
  /** Human status, e.g. "completed the interview", "invited (not started)". */
  status: string;
  /** "R1 Approved" / "R1 Rejected" / null. */
  decision: string | null;
  /** ISO time of completion (or invite) for the message. */
  at: string | null;
}

export interface DuplicateInput {
  email?: string | null;
  phone?: string | null;
}

export interface ExistingCandidateRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  interviewId: string;
  batchId?: string | null;
  decisionStatus?: string | null;
  createdAt?: string | null;
  interviewTitle?: string | null;
  session?: { status?: string | null; completedAt?: string | null; startedAt?: string | null; mediaReviewStatus?: string | null } | null;
}

function statusOf(row: ExistingCandidateRow): { status: string; at: string | null } {
  const s = row.session;
  switch (s?.status) {
    case "COMPLETED":
      return { status: "already completed the interview", at: s.completedAt ?? null };
    case "IN_PROGRESS":
      return { status: "is taking the interview right now", at: s.startedAt ?? null };
    case "ABANDONED":
      return { status: "already started the interview (left early)", at: s.startedAt ?? null };
    case "DISQUALIFIED":
      return { status: "was already disqualified in the interview", at: s.completedAt ?? s.startedAt ?? null };
    default:
      return { status: "is already invited (not started)", at: row.createdAt ?? null };
  }
}

function decisionOf(row: ExistingCandidateRow): string | null {
  const review = row.session?.mediaReviewStatus;
  if (review === "approved" || row.decisionStatus === "approved") return "R1 Approved";
  if (review === "declined" || row.decisionStatus === "rejected") return "R1 Rejected";
  if (review === "set_aside") return "R1 Put aside";
  return null;
}

/** Best match (email first, then phone) for one incoming contact among existing rows. */
export function matchDuplicate(
  input: DuplicateInput,
  existing: ExistingCandidateRow[],
  scope: { interviewId?: string | null; batchId?: string | null } = {},
): DuplicateMatch | null {
  const email = normalizeCandidateEmail(input.email);
  const phone = normalizeCandidatePhone(input.phone);
  if (!email && !phone) return null;
  const pick = (row: ExistingCandidateRow, matchedOn: "email" | "phone"): DuplicateMatch => {
    const { status, at } = statusOf(row);
    return {
      candidateId: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      interviewId: row.interviewId,
      interviewTitle: row.interviewTitle ?? null,
      batchId: row.batchId ?? null,
      matchedOn,
      sameList:
        (!!scope.interviewId && row.interviewId === scope.interviewId) ||
        (!!scope.batchId && !!row.batchId && row.batchId === scope.batchId),
      status,
      decision: decisionOf(row),
      at,
    };
  };
  // Prefer a match in the same interview/batch, then the most advanced status.
  const rank = (r: ExistingCandidateRow) =>
    (r.interviewId === scope.interviewId || (!!scope.batchId && r.batchId === scope.batchId) ? 10 : 0) +
    (r.session?.status === "COMPLETED" ? 3 : r.session?.status ? 2 : 1);
  const sorted = [...existing].sort((a, b) => rank(b) - rank(a));
  if (email) {
    const hit = sorted.find((r) => normalizeCandidateEmail(r.email) === email);
    if (hit) return pick(hit, "email");
  }
  if (phone) {
    const hit = sorted.find((r) => normalizeCandidatePhone(r.phone) === phone);
    if (hit) return pick(hit, "phone");
  }
  return null;
}

function ddmmyyyy(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** e.g. Duplicate: Dewashish Hatekar (x@y.com) already completed the interview "Java Dev" on 12/11/2026 — R1 Approved */
export function duplicateMessage(m: DuplicateMatch): string {
  const who = `${m.name}${m.email ? ` (${m.email})` : m.phone ? ` (${m.phone})` : ""}`;
  const where = m.interviewTitle ? ` — interview "${m.interviewTitle}"` : "";
  const when = ddmmyyyy(m.at);
  const on = when ? ` on ${when}` : "";
  const decision = m.decision ? ` — ${m.decision}` : "";
  const scope = m.sameList ? " (already in this list)" : "";
  return `Duplicate: ${who} ${m.status}${where}${on}${decision}${scope}. Matched by ${m.matchedOn}.`;
}

/** Indexes of rows that repeat an earlier row in the same upload (by email or phone). */
export function duplicatesWithinUpload(rows: DuplicateInput[]): Map<number, number> {
  const firstByEmail = new Map<string, number>();
  const firstByPhone = new Map<string, number>();
  const dupOf = new Map<number, number>();
  rows.forEach((r, i) => {
    const e = normalizeCandidateEmail(r.email);
    const p = normalizeCandidatePhone(r.phone);
    const prev = (e != null ? firstByEmail.get(e) : undefined) ?? (p != null ? firstByPhone.get(p) : undefined);
    if (prev !== undefined) {
      dupOf.set(i, prev);
      return;
    }
    if (e) firstByEmail.set(e, i);
    if (p) firstByPhone.set(p, i);
  });
  return dupOf;
}
