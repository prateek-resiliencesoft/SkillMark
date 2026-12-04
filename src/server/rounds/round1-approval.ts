import "server-only";
import { applyMediaReview } from "@/lib/media-review";
import { setCandidateDecisionStatus } from "../candidate-decision";
import { decisionLockReason } from "@/lib/rounds/model";
import type { Context } from "../context";
import { loadTimeline } from "./timeline";

type Db = Context["supabase"];

/**
 * Approve Round 1 without telling the candidate (deferShortlist semantics: no WhatsApp, no email).
 * Writes both places Round 1's decision is read from: the session review and the candidate.
 * Callers check "Manage decisions" first.
 */
export async function approveRound1Silently(db: Db, candidateId: string, sessionId: string | null): Promise<void> {
  if (sessionId) await applyMediaReview(db, sessionId, "approved");
  await setCandidateDecisionStatus(db, candidateId, "approved");
}

/** Why Round 1's decision can't change (a live / finished / draft Round 2 builds on it), or null. */
export async function round1LockReason(db: Db, candidateId: string): Promise<string | null> {
  return decisionLockReason(await loadTimeline(db, candidateId), 1);
}

/** The Round 1 candidate of a session: `sessions.candidateId`, else the candidate linked by `sessionId`. */
export async function resolveSessionCandidateId(db: Db, sessionId: string, direct: string | null | undefined): Promise<string | null> {
  if (direct) return direct;
  const { data } = await db.from("candidates").select("id").eq("sessionId", sessionId).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}
