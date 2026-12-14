/**
 * Can a Round 2 candidate join right now? Pure, shared by the candidate API (enforcement)
 * and the candidate page (waiting room). Always evaluated with the SERVER clock.
 *
 * - No link / draft round           → invalid
 * - cancelled                       → cancelled
 * - ended                           → completed (no re-entry)
 * - no_show, or a scheduled round past start + duration that nobody started
 *   (the existing `isRoundExpired` rule)  → expired
 * - before the scheduled start      → waiting (waiting room + countdown)
 * - at / after the start, or no scheduled time (as before) → open
 *
 * Late joins keep the existing rules: a live round can be joined until the host ends it or it
 * auto-closes (ROUND2_AUTO_CLOSE_GRACE_S); a never-started round until start + duration.
 */
import { isRoundExpired } from "./reschedule";

export type CandidateAccessState = "open" | "waiting" | "cancelled" | "completed" | "expired" | "invalid";

export interface CandidateAccess {
  state: CandidateAccessState;
  /** Scheduled start (ISO), when there is one. */
  opensAt: string | null;
  /** ms until opensAt by the server clock (0 when open). */
  msUntilOpen: number;
}

export interface CandidateAccessRound {
  status: string;
  scheduledAt: string | null;
  durationMin: number | null;
}

export function candidateRoundAccess(round: CandidateAccessRound | null | undefined, now = Date.now()): CandidateAccess {
  const start = round?.scheduledAt ? Date.parse(round.scheduledAt) : NaN;
  const opensAt = Number.isFinite(start) ? new Date(start).toISOString() : null;
  const out = (state: CandidateAccessState, msUntilOpen = 0): CandidateAccess => ({ state, opensAt, msUntilOpen });
  if (!round || round.status === "draft") return out("invalid");
  if (round.status === "cancelled") return out("cancelled");
  if (round.status === "ended") return out("completed");
  if (round.status === "no_show") return out("expired");
  if (round.status !== "scheduled" && round.status !== "live") return out("invalid");
  if (isRoundExpired({ status: round.status, scheduledAt: round.scheduledAt, durationMin: round.durationMin ?? 45 }, now)) return out("expired");
  if (opensAt && now < start) return out("waiting", start - now);
  return out("open");
}

/** Message for a candidate who cannot join (API error text and page copy). */
export function candidateAccessMessage(state: CandidateAccessState): string {
  switch (state) {
    case "waiting":
      return "Your interview has not started yet. You can join once your scheduled time arrives.";
    case "cancelled":
      return "This interview has been cancelled. The hiring team will contact you if it is rescheduled.";
    case "completed":
      return "This interview has ended. Thank you for your time!";
    case "expired":
      return "This interview link has expired. Please contact the hiring team for a new time.";
    case "invalid":
      return "This interview link is not valid";
    default:
      return "";
  }
}

/** Remaining time as "2d 03h 04m 05s" / "03h 04m 05s" / "04m 05s". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${p(h)}h ${p(m)}m ${p(s)}s`;
  if (h > 0) return `${p(h)}h ${p(m)}m ${p(s)}s`;
  return `${p(m)}m ${p(s)}s`;
}

/** Next waiting-room re-check: every minute, sooner near the start, and right at zero. */
export function nextAccessCheckMs(msUntilOpen: number): number {
  if (msUntilOpen <= 0) return 5_000;
  return Math.max(1_000, Math.min(60_000, msUntilOpen + 500));
}
