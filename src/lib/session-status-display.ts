/**
 * Human labels, colours and explanations for the interview sessions table.
 * Round 1 (the AI interview), the reviewer's decision and Round 2 (the live panel) are kept
 * apart so a row never mixes "Completed", "Approved" and "Quit early" in one cell.
 * Pure: the same fields the table already loads, no new data semantics.
 */
import { formatSessionStatusLabel, NEVER_REACHED_FIRST_QUESTION, neverReachedFirstQuestion, type PreflightSessionFields } from "./preflight";
import { isRoundExpired } from "./round-two/reschedule";
import { isQuitEarly } from "./session-link";

export type StatusTone = "success" | "info" | "live" | "warning" | "danger" | "neutral";

export interface StatusDisplay {
  label: string;
  tone: StatusTone;
  /** One-line explanation shown as a tooltip and in the legend. */
  hint: string;
}

type Session = (PreflightSessionFields & { endReason?: string | null }) | null | undefined;

/** Round 1: the AI interview session. */
export function round1Display(session: Session, opts: { linkExpired?: boolean } = {}, nowMs = Date.now()): StatusDisplay {
  const label = formatSessionStatusLabel(session, nowMs);
  if (isQuitEarly(session)) {
    return { label: "Quit early", tone: "warning", hint: "Finished, but the candidate ended the interview before the last question." };
  }
  switch (label) {
    case "Completed":
      return { label: "Completed", tone: "success", hint: "The candidate finished the AI interview. Score and report are ready." };
    case "In Progress":
      return { label: "In progress", tone: "live", hint: "The candidate is in the AI interview right now." };
    case "Setting up":
      return { label: "Setting up", tone: "info", hint: "The candidate is checking mic, camera and screen share." };
    case "Opened link":
      return { label: "Opened link", tone: "info", hint: "The candidate opened the invite link but has not started setup." };
    case "Abandoned":
      return neverReachedFirstQuestion(session)
        ? { label: "Left in setup", tone: "danger", hint: `${NEVER_REACHED_FIRST_QUESTION}: left before the interview began.` }
        : { label: "Abandoned", tone: "danger", hint: "Started the interview, then left and never came back." };
    case "Disqualified":
      return { label: "Disqualified", tone: "danger", hint: "Stopped by the interview's integrity rules." };
    case "Not Started":
      return opts.linkExpired
        ? { label: "Link expired", tone: "danger", hint: "The invite link expired before the candidate started. Extend it or send a new link." }
        : { label: "Not started", tone: "neutral", hint: "Invited, but has not opened the interview yet." };
    default:
      return { label, tone: "neutral", hint: label };
  }
}

/** Reviewer decision on Round 1. Null when there is nothing to show. */
export function decisionDisplay(decisionStatus: string | null | undefined, round1Finished: boolean): StatusDisplay | null {
  switch (decisionStatus) {
    case "approved":
      return { label: "R1 Approved", tone: "success", hint: "Passed Round 1. Can be scheduled for the Round 2 panel interview." };
    case "rejected":
      return { label: "R1 Rejected", tone: "danger", hint: "Not moving forward after Round 1." };
    case "followup_sent":
      return { label: "R1 Follow-up sent", tone: "warning", hint: "A follow-up message was sent because the candidate left early." };
    default:
      return round1Finished
        ? { label: "Needs review", tone: "info", hint: "Round 1 is finished. Open the result to approve or reject." }
        : null;
  }
}

export interface Round2Meta {
  status: string;
  reportStatus: string;
  scheduledAt: string | null;
  durationMin?: number | null;
  /** All Round 2 attempts for this candidate (more than 1 = rescheduled). */
  attempts?: number;
}

/** Round 2: the live panel interview (latest attempt). Null when there is none and none is expected. */
export function round2Display(r2: Round2Meta | null | undefined, approved: boolean, nowMs = Date.now()): StatusDisplay | null {
  if (!r2) {
    return approved ? { label: "Not scheduled", tone: "neutral", hint: "Approved, but Round 2 has not been scheduled yet." } : null;
  }
  switch (r2.status) {
    case "draft":
      return { label: "Draft", tone: "neutral", hint: "Round 2 question plan saved, not scheduled yet." };
    case "scheduled":
      return isRoundExpired({ status: r2.status, scheduledAt: r2.scheduledAt, durationMin: r2.durationMin ?? 45 }, nowMs)
        ? { label: "Missed slot", tone: "warning", hint: "The scheduled time passed and nobody started it. Reschedule it." }
        : { label: "Scheduled", tone: "info", hint: "Round 2 is booked. The candidate and panel have their links." };
    case "live":
      return { label: "Live now", tone: "live", hint: "The Round 2 panel interview is happening now." };
    case "ended":
      return { label: "Ended", tone: "success", hint: "The Round 2 interview is over." };
    case "no_show":
      return { label: "No-show", tone: "warning", hint: "The candidate did not join Round 2." };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral", hint: "This Round 2 was cancelled." };
    default:
      return { label: r2.status.replaceAll("_", " "), tone: "neutral", hint: r2.status };
  }
}

/**
 * Status column lines for a sessions-table row: Round 1 always, Round 2 when it
 * exists or is expected (approved). Each line uses that round's actual state
 * (not started / scheduled / in progress / completed / ended / …).
 */
export function statusColumnDisplays(
  session: Session,
  r2: Round2Meta | null | undefined,
  opts: { approved?: boolean; linkExpired?: boolean; includeR2?: boolean } = {},
  nowMs = Date.now(),
): { r1: StatusDisplay; r2: StatusDisplay | null } {
  const r1 = round1Display(session, { linkExpired: opts.linkExpired }, nowMs);
  if (opts.includeR2 === false) return { r1, r2: null };
  return { r1, r2: round2Display(r2 ?? null, !!opts.approved, nowMs) };
}

/** Round 2 report state, only once the round has ended. */
export function round2ReportDisplay(r2: Round2Meta | null | undefined): StatusDisplay | null {
  if (!r2 || r2.status !== "ended") return null;
  switch (r2.reportStatus) {
    case "ready":
      return { label: "Report ready", tone: "success", hint: "The Round 2 report has been generated." };
    case "pending":
    case "generating":
      return { label: "Report in progress", tone: "info", hint: "Transcribing the recording, then writing the report." };
    case "failed":
      return { label: "Report failed", tone: "danger", hint: "Report generation failed. Open Round 2 to retry." };
    default:
      return null;
  }
}

export function rescheduledDisplay(r2: Round2Meta | null | undefined): StatusDisplay | null {
  const n = r2?.attempts ?? 1;
  return n > 1 ? { label: `Attempt ${n}`, tone: "neutral", hint: `Rescheduled: this is attempt ${n}. Earlier attempts are kept as history.` } : null;
}

/** Tailwind classes per tone (outline badge style used across the app). */
export const STATUS_TONE_CLASS: Record<StatusTone, string> = {
  success: "border-green-600/40 bg-green-600/10 text-green-700 dark:text-green-400",
  info: "border-blue-600/40 bg-blue-600/10 text-blue-700 dark:text-blue-400",
  live: "border-violet-600/40 bg-violet-600/10 text-violet-700 dark:text-violet-400",
  warning: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  danger: "border-red-600/40 bg-red-600/10 text-red-700 dark:text-red-400",
  neutral: "border-muted-foreground/30 bg-muted/40 text-muted-foreground",
};

/** Legend rows: every label the table can show, grouped by column. */
export const STATUS_LEGEND: { column: string; items: StatusDisplay[] }[] = [
  {
    column: "Round 1 · AI interview",
    items: [
      round1Display(null),
      round1Display(null, { linkExpired: true }),
      { label: "Opened link", tone: "info", hint: "Opened the invite link but has not started setup." },
      { label: "Setting up", tone: "info", hint: "Checking mic, camera and screen share." },
      { label: "In progress", tone: "live", hint: "In the AI interview right now." },
      { label: "Completed", tone: "success", hint: "Finished the AI interview." },
      { label: "Quit early", tone: "warning", hint: "Ended the interview before the last question." },
      { label: "Left in setup", tone: "danger", hint: "Left before the interview began." },
      { label: "Abandoned", tone: "danger", hint: "Started, then left and never came back." },
      { label: "Disqualified", tone: "danger", hint: "Stopped by the integrity rules." },
    ],
  },
  {
    column: "Decision · after Round 1",
    items: [
      decisionDisplay(null, true)!,
      decisionDisplay("approved", true)!,
      decisionDisplay("rejected", true)!,
      decisionDisplay("followup_sent", true)!,
    ],
  },
  {
    column: "Round 2 · live panel",
    items: [
      round2Display(null, true)!,
      { label: "Scheduled", tone: "info", hint: "Booked; the candidate and panel have their links." },
      { label: "Missed slot", tone: "warning", hint: "The time passed and nobody started it." },
      { label: "Live now", tone: "live", hint: "Happening now." },
      { label: "Ended", tone: "success", hint: "Over. The report follows." },
      { label: "No-show", tone: "warning", hint: "The candidate did not join." },
      { label: "Cancelled", tone: "neutral", hint: "Cancelled." },
      { label: "Report ready", tone: "success", hint: "Round 2 report generated." },
      { label: "Report in progress", tone: "info", hint: "Transcribing, then writing the report." },
      { label: "Report failed", tone: "danger", hint: "Open Round 2 to retry." },
      { label: "Attempt 2", tone: "neutral", hint: "Rescheduled; earlier attempts kept as history." },
    ],
  },
];
