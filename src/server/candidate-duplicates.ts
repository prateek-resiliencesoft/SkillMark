/**
 * Server-side duplicate check before candidates are saved: same email or phone already used
 * by a candidate anywhere in the organization.
 */
import { TRPCError } from "@trpc/server";
import {
  duplicateMessage,
  matchDuplicate,
  normalizeCandidateEmail,
  normalizeCandidatePhone,
  type DuplicateInput,
  type DuplicateMatch,
  type ExistingCandidateRow,
} from "@/lib/candidate-duplicates";
import type { Context } from "./context";

type Db = Context["supabase"];

/** PostgREST or-filter value, quoted so dots/@ in emails parse as data. */
const q = (v: string) => `"${v.replace(/["\\]/g, "")}"`;

/** One result per input (null = not a duplicate). */
export async function findCandidateDuplicates(
  db: Db,
  organizationId: string,
  inputs: DuplicateInput[],
  scope: { interviewId?: string | null; batchId?: string | null } = {},
): Promise<(DuplicateMatch | null)[]> {
  const emails = [...new Set(inputs.map((i) => normalizeCandidateEmail(i.email)).filter((e): e is string => !!e))];
  const phones = [...new Set(inputs.map((i) => normalizeCandidatePhone(i.phone)).filter((p): p is string => !!p))];
  if (emails.length === 0 && phones.length === 0) return inputs.map(() => null);

  // Narrow in the DB (case-insensitive email, phone ending in the same last 4 digits), then
  // match exactly on the normalized values below.
  const filters = [
    ...emails.map((e) => `email.ilike.${q(e)}`),
    ...[...new Set(phones.map((p) => p.slice(-4)))].map((tail) => `phone.like.*${tail}`),
  ];
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < filters.length; i += 80) {
    const { data, error } = await db
      .from("candidates")
      .select(
        "id, name, email, phone, interviewId, batchId, decisionStatus, createdAt, session:sessions!candidates_sessionId_fkey(status, completedAt, startedAt, mediaReviewStatus), interview:interviews(id, title, project:projects(organizationId))",
      )
      .or(filters.slice(i, i + 80).join(","))
      .limit(1000);
    if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `Duplicate check failed: ${error.message}` });
    rows.push(...((data ?? []) as Record<string, unknown>[]));
  }

  const existing: ExistingCandidateRow[] = rows
    .filter((r) => {
      const iv = r.interview as { project?: { organizationId?: string } | null } | null;
      return iv?.project?.organizationId === organizationId;
    })
    .map((r) => ({
      id: r.id as string,
      name: r.name as string,
      email: (r.email as string | null) ?? null,
      phone: (r.phone as string | null) ?? null,
      interviewId: r.interviewId as string,
      batchId: (r.batchId as string | null) ?? null,
      decisionStatus: (r.decisionStatus as string | null) ?? null,
      createdAt: (r.createdAt as string | null) ?? null,
      interviewTitle: ((r.interview as { title?: string } | null)?.title as string | undefined) ?? null,
      session: (r.session as ExistingCandidateRow["session"]) ?? null,
    }));
  return inputs.map((input) => matchDuplicate(input, existing, scope));
}

/** Throws CONFLICT (with a readable message) when the contact already exists in the org. */
export async function assertNotDuplicateCandidate(
  db: Db,
  organizationId: string,
  input: DuplicateInput,
  scope: { interviewId?: string | null; batchId?: string | null } = {},
): Promise<void> {
  const [match] = await findCandidateDuplicates(db, organizationId, [input], scope);
  if (match) throw new TRPCError({ code: "CONFLICT", message: duplicateMessage(match) });
}

/** Owner/Admin (effective role) may explicitly add a duplicate anyway. */
export function canOverrideDuplicates(role: string | null | undefined): boolean {
  return role === "OWNER" || role === "ADMIN";
}
