/**
 * Every round-outcome WhatsApp goes through ONE approved Meta template:
 * `next_round_update_utility` (UTILITY, en_US), body
 *   "Hi {{1}}, This is an update regarding your application with RESILIENCESOFT. {{2}} Regards,"
 * {{1}} = candidate name only, {{2}} = the full context text built here. Pure and unit-tested.
 */

export const WHATSAPP_ROUND_OUTCOME_TEMPLATE = {
  name: "next_round_update_utility",
  category: "UTILITY",
  language: "en_US",
  body: "Hi {{1}}, This is an update regarding your application with RESILIENCESOFT. {{2}} Regards,",
} as const;

const IST = "Asia/Kolkata";
const MAX_PARAM_LEN = 1000;

/** Meta body parameters: one line, no tabs, no runs of 5+ spaces, trimmed. */
export function sanitizeWhatsappParam(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/[\r\n\t\u000b\f\u2028\u2029]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, MAX_PARAM_LEN)
    .trim();
}

export function roundLabel(roundNumber: number | null | undefined): string {
  return `Round ${roundNumber && roundNumber > 0 ? roundNumber : 1}`;
}

/** "15 Dec 2026" and "11:00 AM" in IST. */
export function formatIstDateTimeParts(iso: string): { date: string; time: string } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: IST, day: "numeric", month: "short", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
  return { date, time };
}

export type RoundOutcomeMessage =
  | {
      kind: "shortlisted";
      roundName: string;
      nextRound: string;
      /** Scheduled meeting: date/time + link. Missing schedule or link → "will share shortly". */
      meeting?: { scheduledAt: string | null | undefined; link: string | null | undefined } | null;
    }
  | { kind: "final_approved" }
  | {
      /** Sent to a panel member, not the candidate: their own join link. */
      kind: "panel_invite";
      candidateName: string | null | undefined;
      title: string;
      role: "interviewer" | "observer";
      scheduledAt: string | null | undefined;
      link: string;
      /** The join page asks them to sign in with this address. */
      email: string;
      rescheduled?: boolean;
      note?: string | null;
    }
  | {
      /** To the candidate: the new time and their new link. */
      kind: "candidate_rescheduled";
      title: string;
      scheduledAt: string | null | undefined;
      link: string;
      note?: string | null;
    }
  | { kind: "declined"; roundName: string; reason?: string | null };

/** {{2}} for the outcome. */
export function buildRoundOutcomeContext(m: RoundOutcomeMessage): string {
  let text: string;
  if (m.kind === "panel_invite") {
    const who = sanitizeWhatsappParam(m.candidateName) || "a candidate";
    const at = m.scheduledAt ? formatIstDateTimeParts(m.scheduledAt) : null;
    const when = at ? `on ${at.date} at ${at.time} IST` : "(time to be shared)";
    const intro = m.rescheduled
      ? `The interview panel for ${who} (${sanitizeWhatsappParam(m.title)}) has been rescheduled ${when}.`
      : `You are invited to join the interview panel for ${who} (${sanitizeWhatsappParam(m.title)}) as ${m.role} ${when}.`;
    const note = sanitizeWhatsappParam(m.note).replace(/[.\s]+$/, "");
    text = `${intro} ${note ? `Note: ${note}. ` : ""}Join here: ${sanitizeWhatsappParam(m.link)} (sign in with ${sanitizeWhatsappParam(m.email)}).`;
  } else if (m.kind === "candidate_rescheduled") {
    const at = m.scheduledAt ? formatIstDateTimeParts(m.scheduledAt) : null;
    const when = at ? `to ${at.date} at ${at.time} IST` : "(time to be shared)";
    const note = sanitizeWhatsappParam(m.note).replace(/[.\s]+$/, "");
    text = `Your interview (${sanitizeWhatsappParam(m.title)}) has been rescheduled ${when}. ${note ? `Note: ${note}. ` : ""}Join here: ${sanitizeWhatsappParam(m.link)} (any earlier link no longer works).`;
  } else if (m.kind === "final_approved") {
    text = "Congratulations! You have successfully cleared all interview rounds. Our HR team will contact you shortly with the next steps.";
  } else if (m.kind === "declined") {
    const reason = sanitizeWhatsappParam(m.reason).replace(/[.\s]+$/, "");
    text =
      `Thank you for your time and effort during ${sanitizeWhatsappParam(m.roundName) || "the interview"}. ` +
      "After careful review, we will not be moving forward with your application at this time. " +
      (reason ? `Reason: ${reason}. ` : "") +
      "We wish you the very best in your career.";
  } else {
    const intro = `Congratulations! You have cleared ${sanitizeWhatsappParam(m.roundName) || "the current round"} and are shortlisted for ${sanitizeWhatsappParam(m.nextRound) || "the next round"}.`;
    const when = m.meeting?.scheduledAt ? formatIstDateTimeParts(m.meeting.scheduledAt) : null;
    const link = sanitizeWhatsappParam(m.meeting?.link);
    text = when && link
      ? `${intro} Your interview is scheduled on ${when.date} at ${when.time} IST. Join here: ${link}`
      : `${intro} Our team will share the schedule and meeting link with you shortly.`;
  }
  return sanitizeWhatsappParam(text);
}

/** Meta body_variables: [{{1}} candidate name, {{2}} context]. */
export function roundOutcomeWhatsappVariables(name: string | null | undefined, m: RoundOutcomeMessage): string[] {
  return [sanitizeWhatsappParam(name) || "there", buildRoundOutcomeContext(m)];
}

/** Exact WhatsApp text, for recruiter previews. */
export function previewRoundOutcomeWhatsapp(name: string | null | undefined, m: RoundOutcomeMessage): string {
  const [n, c] = roundOutcomeWhatsappVariables(name || "Candidate", m);
  return WHATSAPP_ROUND_OUTCOME_TEMPLATE.body.replace("{{1}}", n).replace("{{2}}", c);
}

/** Decline reason as the recruiter entered it: written reason, else the chosen reason tags as labels. */
export function declineReasonText(reason: string | null | undefined, tagLabels: readonly string[] = []): string {
  const r = sanitizeWhatsappParam(reason);
  if (r) return r;
  return tagLabels.map((t) => sanitizeWhatsappParam(t)).filter(Boolean).join(", ");
}
