/**
 * Round 2 live transcript has two writers (pure helpers, no I/O):
 *   - the hidden LiveKit agent: one stream per participant, speaker from the LiveKit
 *     identity (cand_… / user_…) — the source of truth when it is running;
 *   - browser "part" STT (participantId `part:…`): ~10 s cand / panel uploads, speaker
 *     from the recorded track — the fallback when the agent is not in the room.
 *
 * The panel track is "everything the candidate hears", so when a panel mic picks up
 * the candidate (same room / speakerphone) the candidate's words also arrive on the
 * panel track and were saved as "Interviewer". These helpers decide, across roles,
 * which copy wins.
 */
import { findOverlappingTranscriptSegment, isPartParticipant, type ExistingTranscriptSegment } from "./recording";

export type TranscriptRole = "candidate" | "interviewer";
export type RoledSegment = ExistingTranscriptSegment & { speakerRole: TranscriptRole };

/** Cross-role copies must be nearly simultaneous (same sound on two mics), not a later echo-back question. */
export const CROSS_ROLE_TOLERANCE_MS = 1_500;
/** Agent wrote a line this recently → it is live in the room and part STT can stand down. */
export const AGENT_ACTIVE_WINDOW_MS = 60_000;

/** Agent rows carry the LiveKit identity; part / joined-recording rows don't. */
export function isAgentParticipant(participantId: string | null | undefined): boolean {
  const id = String(participantId ?? "");
  return !!id && !isPartParticipant(id) && !id.startsWith("recording:");
}

export type PartRowPlan =
  | { action: "insert"; deleteIds: string[] }
  | { action: "skip"; reason: "same-role" | "agent" | "cross-role" };

/**
 * One new part row vs rows already saved near it (any role):
 *  - same role + same words → skip (as before);
 *  - an agent row with the same words in the other role → skip (identity wins);
 *  - candidate part row copying an interviewer part row → keep the candidate one
 *    (the cand track is the candidate's own mic) and delete the interviewer copy;
 *  - interviewer part row copying a candidate row → skip.
 */
export function planPartRowInsert(
  incoming: { text: string; startMs: number; endMs: number; speakerRole: TranscriptRole },
  existing: readonly RoledSegment[],
): PartRowPlan {
  const same = existing.filter((e) => e.speakerRole === incoming.speakerRole);
  if (findOverlappingTranscriptSegment(incoming, same)) return { action: "skip", reason: "same-role" };
  const other = existing.filter((e) => e.speakerRole !== incoming.speakerRole);
  const agentCopy = findOverlappingTranscriptSegment(incoming, other.filter((e) => isAgentParticipant(e.participantId)), CROSS_ROLE_TOLERANCE_MS);
  if (agentCopy) return { action: "skip", reason: "agent" };
  const partCopies = other.filter(
    (e) => !isAgentParticipant(e.participantId) && findOverlappingTranscriptSegment(incoming, [e], CROSS_ROLE_TOLERANCE_MS),
  );
  if (!partCopies.length) return { action: "insert", deleteIds: [] };
  if (incoming.speakerRole === "candidate") {
    return { action: "insert", deleteIds: partCopies.filter((e) => isPartParticipant(e.participantId)).map((e) => e.id) };
  }
  return { action: "skip", reason: "cross-role" };
}

/** Agent line just saved: other-role part rows carrying the same words are mic bleed → delete them. */
export function crossRolePartCopies(
  incoming: { text: string; startMs: number; endMs: number; speakerRole: TranscriptRole },
  existing: readonly RoledSegment[],
): string[] {
  return existing
    .filter(
      (e) =>
        e.speakerRole !== incoming.speakerRole &&
        isPartParticipant(e.participantId) &&
        !!findOverlappingTranscriptSegment(incoming, [e], CROSS_ROLE_TOLERANCE_MS),
    )
    .map((e) => e.id);
}

/** Live panel order: by speech time, then end time, then id (stable across polls). */
export function compareBySpeechTime(
  a: { startMs: number; endMs: number; id?: string },
  b: { startMs: number; endMs: number; id?: string },
): number {
  return a.startMs - b.startMs || a.endMs - b.endMs || String(a.id ?? "").localeCompare(String(b.id ?? ""));
}
