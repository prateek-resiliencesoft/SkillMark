/**
 * Invite message templates (shared by server send + settings preview).
 *
 * Placeholders: {{name}} {{interviewTitle}} {{organization}} {{link}}
 * {{duration}} {{batchName}} {{scheduleNotice}}
 */

export interface MessageTemplates {
  emailSubject: string;
  emailBody: string;
  whatsappBody: string;
}

export interface TemplateVars {
  name: string;
  interviewTitle: string;
  organization: string;
  link: string;
  duration: string;
  batchName: string;
  scheduledAt?: string;
  expiresAt?: string;
  scheduleNotice?: string;
}

export const TEMPLATE_PLACEHOLDERS: (keyof TemplateVars)[] = [
  "name",
  "interviewTitle",
  "organization",
  "link",
  "duration",
  "batchName",
  "scheduleNotice",
];

/**
 * Zone every candidate-facing date/time is shown in. There is no per-org/project timezone
 * setting yet and the audience is India, so all messages and candidate pages use IST.
 * Server containers run in UTC, so never rely on the process zone.
 */
export const DISPLAY_TIME_ZONE = "Asia/Kolkata";

/** Short zone label for the formatted text ("IST" for India; Intl's short name otherwise). */
function zoneLabel(date: Date, timeZone: string): string {
  if (timeZone === "Asia/Kolkata" || timeZone === "Asia/Calcutta") return "IST";
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
      .formatToParts(date)
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

/**
 * Readable date + time in an explicit zone, e.g. `Fri, 4 Dec 2026, 6:18 PM IST`.
 * Defaults to IST so server-rendered messages (UTC containers) and browser pages agree
 * with the stored instant. An invalid zone falls back to IST.
 */
export function formatDateTime(d: string | Date, timeZone: string = DISPLAY_TIME_ZONE): string {
  const date = typeof d === "string" ? new Date(d) : d;
  if (isNaN(date.getTime())) return String(d);
  const build = (tz: string) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
    const period = get("dayPeriod").toUpperCase();
    return `${get("weekday")}, ${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${period} ${zoneLabel(date, tz)}`;
  };
  try {
    return build(timeZone);
  } catch {
    return build(DISPLAY_TIME_ZONE);
  }
}

export function formatScheduleNotice(
  scheduledAt?: string | Date | null,
  expiresAt?: string | Date | null,
  timeZone: string = DISPLAY_TIME_ZONE,
): string {
  const hasSched = !!scheduledAt;
  const hasExp = !!expiresAt;

  if (hasSched && hasExp) {
    return `Scheduled for: ${formatDateTime(scheduledAt!, timeZone)} · Link active until: ${formatDateTime(expiresAt!, timeZone)}`;
  }
  if (hasSched) {
    return `Scheduled for: ${formatDateTime(scheduledAt!, timeZone)}`;
  }
  if (hasExp) {
    return `Link active until: ${formatDateTime(expiresAt!, timeZone)}`;
  }
  return "You may start at your convenience.";
}

export const DEFAULT_TEMPLATES: MessageTemplates = {
  emailSubject: "Your interview invitation: {{interviewTitle}}",
  emailBody: `Hello {{name}}, your interview for {{interviewTitle}} with {{organization}} is ready.

{{scheduleNotice}}

Start here:
{{link}}

This link is personal to you. Please open it on a laptop using Chrome or Edge, with a working microphone and camera.`,
  whatsappBody: `Hello {{1}}, your interview for {{2}} with {{3}} is ready.

{{4}}

Start here: {{5}}

This link is personal to you. Please open it on a laptop using Chrome or Edge, with a working microphone and camera.`,
};

/**
 * Text to submit in ResilioHub → Templates (category: UTILITY). WhatsApp
 * business-initiated messages must use an approved template, so this body is
 * fixed by Meta; we fill its variables:
 * {{1}} name, {{2}} interview title, {{3}} organization, {{4}} schedule notice, {{5}} link.
 */
export const WHATSAPP_META_TEMPLATE = {
  name: "interview_invite",
  category: "UTILITY",
  language: "en",
  body: `Hello {{1}}, your interview for {{2}} with {{3}} is ready.

{{4}}

Start here: {{5}}

This link is personal to you. Please open it on a laptop using Chrome or Edge, with a working microphone and camera.`,
  example: [
    "Priya Sharma",
    "Senior React Developer",
    "Acme Corp",
    "Scheduled for: Sat, 2 Nov 2024, 10:00 AM IST · Link active until: Sun, 3 Nov 2024, 11:59 PM IST",
    "https://app.example.com/i/invite/abc123xyz789",
  ],
};

/**
 * Meta UTILITY template for team alerts when a candidate finishes.
 * {{1}} recipient name, {{2}} candidate name, {{3}} interview title,
 * {{4}} organization, {{5}} report deep-link.
 */
export const WHATSAPP_COMPLETION_META_TEMPLATE = {
  name: "interview_completed",
  category: "UTILITY",
  language: "en",
  // Meta rejects bodies that end on a variable — keep a fixed sentence after {{5}}.
  body: `Hi {{1}}, {{2}} just completed the interview for {{3}} at {{4}}.

Open the report here:
{{5}}

Thanks — Resiliencesoft Interview AI.`,
  example: [
    "Alex Chen",
    "Priya Sharma",
    "Senior React Developer",
    "Acme Corp",
    "https://app.example.com/interviews/abc/results?session=xyz",
  ],
};

export interface CompletionTemplateVars {
  recipientName: string;
  candidateName: string;
  interviewTitle: string;
  organization: string;
  link: string;
}

export function whatsappBodyVariables(v: TemplateVars): string[] {
  const notice = v.scheduleNotice ?? formatScheduleNotice(v.scheduledAt, v.expiresAt);
  return [v.name, v.interviewTitle, v.organization, notice, v.link];
}

export function whatsappCompletionBodyVariables(v: CompletionTemplateVars): string[] {
  return [v.recipientName, v.candidateName, v.interviewTitle, v.organization, v.link];
}

export function renderWhatsappPreview(v: TemplateVars, customBody?: string): string {
  const notice = v.scheduleNotice ?? formatScheduleNotice(v.scheduledAt, v.expiresAt);
  const values = [v.name, v.interviewTitle, v.organization, notice, v.link];
  const template = customBody?.trim() || WHATSAPP_META_TEMPLATE.body;
  let text = template.replace(/\{\{(\d)\}\}/g, (m, i: string) => values[Number(i) - 1] ?? m);
  text = renderTemplate(text, { ...v, scheduleNotice: notice });
  return text;
}

/**
 * Meta UTILITY template for incomplete / abandoned interviews (auto on abandon when
 * interviews.autoLeftFollowup, else manual). Body must match approved WABA
 * interview_incomplete_reminder (en_US).
 *
 * body_variables[i] fills {{i+1}}:
 * {{1}} candidate name
 * {{2}} "RESILIENCESOFT For {position}"
 * {{3}} support phone
 * {{4}} resume invite link
 * {{5}} expiry ("2026-12-31 at 23:59")
 *
 * Reading order in body: Hi {{1}} → with {{2}} → Resume {{4}} → before {{5}} → contact {{3}}
 */

export const WHATSAPP_FOLLOWUP_META_TEMPLATE = {
  name: "interview_incomplete_reminder",
  category: "UTILITY",
  language: "en_US",
  /** Fixed Meta HEADER (no variables). */
  header: "Regarding Your Interview with RESILIENCESOFT",
  body: `Hi {{1}},

Your interview with {{2}} is currently incomplete.

You can resume your interview using the link below:

🔗 Resume Interview: {{4}}

Please complete your interview before {{5}} , as the link will expire thereafter.

For any assistance, please contact {{3}}.

Wish you all the best for your interview!`,
  // Array index i fills {{i+1}}
  example: [
    "Prateek", // {{1}} Candidate Name
    "RESILIENCESOFT For MERN Position", // {{2}} Interview Name
    "92019 96377", // {{3}} Contact Number
    "https://example.com/restart", // {{4}} Resume Link
    "2026-12-31 at 23:59", // {{5}} Expiry Date
  ],
};


export const FOLLOWUP_EMAIL_SUBJECT = "Regarding Your Interview with RESILIENCESOFT";

export const FOLLOWUP_BRAND = "RESILIENCESOFT";

export interface FollowupTemplateVars {
  name: string;
  supportPhone: string;
  link: string;
  expiresAt: string | Date;
  /** Interview title / position (e.g. MERN). */
  position: string;
  /** Ignored for Meta body — brand is always RESILIENCESOFT. Kept for callers. */
  organization?: string;
}

/** Default zone for the expiry text: no per-org/project timezone setting exists, and the audience is India. */
export const FOLLOWUP_DEFAULT_TIME_ZONE = DISPLAY_TIME_ZONE;

/** How far to push link expiry when sending a follow-up and the current deadline is missing/past. */
export const FOLLOWUP_EXTEND_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Split expiry for display. Date = `YYYY-MM-DD`, time = `HH.mm` (24h, Meta sample style
 * e.g. `2023-12-31 at 23.59`). Always derived from the live `expiresAt` value.
 */
export function followupExpiryParts(
  expiresAt: string | Date,
  timeZone: string = FOLLOWUP_DEFAULT_TIME_ZONE,
): { date: string; time: string } {
  const d = typeof expiresAt === "string" ? new Date(expiresAt) : expiresAt;
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid expiresAt: ${String(expiresAt)}`);
  }
  const fmt = (tz: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? "";
    let hour = get("hour");
    // Some engines emit "24" for midnight; Meta-style expects 00–23.
    if (hour === "24") hour = "00";
    return {
      date: `${get("year")}-${get("month")}-${get("day")}`,
      time: `${hour}.${get("minute")}`,
    };
  };
  try {
    return fmt(timeZone);
  } catch {
    return fmt(FOLLOWUP_DEFAULT_TIME_ZONE); // invalid IANA zone
  }
}

/**
 * Single Meta {{5}} value from the candidate's live expiresAt, in the same readable form
 * as the invite (`Fri, 4 Dec 2026, 6:18 PM IST`). Throws on an invalid date (callers rely on it).
 */
export function formatFollowupExpiryLabel(
  expiresAt: string | Date,
  timeZone: string = FOLLOWUP_DEFAULT_TIME_ZONE,
): string {
  const d = typeof expiresAt === "string" ? new Date(expiresAt) : expiresAt;
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid expiresAt: ${String(expiresAt)}`);
  return formatDateTime(d, timeZone);
}

/**
 * Normalise a phone number for WhatsApp to E.164, or null if not plausible.
 * Strips spaces/()/-; "00…" → "+…"; Indian 10-digit mobile (6-9…) → "+91…";
 * 12 digits starting 91 → "+91…". Result must be + then 8-15 digits.
 */
export function normalizeWhatsappPhone(raw: string | null | undefined): string | null {
  let p = String(raw ?? "").replace(/[\s()-]/g, "");
  if (p.startsWith("00")) p = `+${p.slice(2)}`;
  else if (/^[6-9]\d{9}$/.test(p)) p = `+91${p}`;
  else if (/^91\d{10}$/.test(p)) p = `+${p}`;
  return /^\+\d{8,15}$/.test(p) ? p : null;
}

/** {{2}} in Meta: "RESILIENCESOFT For MERN Position" */
export function followupRolePhrase(position: string): string {
  const role = position.trim() || "Interview";
  // Avoid "RESILIENCESOFT For RESILIENCESOFT For …" if title already includes brand.
  if (/^RESILIENCESOFT\s+For\s+/i.test(role)) return role;
  return `${FOLLOWUP_BRAND} For ${role}`;
}

export function followupBodyVariables(v: FollowupTemplateVars, timeZone?: string): string[] {
  // Index = Meta {{n}} - 1.
  return [
    v.name, // {{1}} Candidate Name
    followupRolePhrase(v.position), // {{2}} Interview Name
    v.supportPhone, // {{3}} Contact Number
    v.link, // {{4}} Resume Link
    formatFollowupExpiryLabel(v.expiresAt, timeZone), // {{5}} Expiry Date
  ];
}

export function renderFollowupEmailText(v: FollowupTemplateVars, timeZone?: string): string {
  const expiry = formatFollowupExpiryLabel(v.expiresAt, timeZone);
  const role = followupRolePhrase(v.position);
  // Match approved Meta body (space before comma after expiry); email omits emoji link prefix.
  return `Hi ${v.name},

Your interview with ${role} is currently incomplete.

You can resume your interview using the link below:

Resume Interview: ${v.link}

Please complete your interview before ${expiry} , as the link will expire thereafter.

For any assistance, please contact ${v.supportPhone}.

Wish you all the best for your interview!`;
}

/** Preview of the follow-up body with the given values (defaults to the Meta example). */
export function renderWhatsappFollowupPreview(values: string[] = WHATSAPP_FOLLOWUP_META_TEMPLATE.example): string {
  return WHATSAPP_FOLLOWUP_META_TEMPLATE.body.replace(/\{\{(\d)\}\}/g, (m, i: string) => values[Number(i) - 1] ?? m);
}

export function renderWhatsappCompletionPreview(
  v: CompletionTemplateVars,
  customBody?: string,
): string {
  const values = whatsappCompletionBodyVariables(v);
  const template = customBody?.trim() || WHATSAPP_COMPLETION_META_TEMPLATE.body;
  return template.replace(/\{\{(\d)\}\}/g, (m, i: string) => values[Number(i) - 1] ?? m);
}

export function mergeTemplates(stored: Partial<MessageTemplates> | null | undefined): MessageTemplates {
  return {
    emailSubject: stored?.emailSubject?.trim() || DEFAULT_TEMPLATES.emailSubject,
    emailBody: stored?.emailBody?.trim() || DEFAULT_TEMPLATES.emailBody,
    whatsappBody: stored?.whatsappBody?.trim() || DEFAULT_TEMPLATES.whatsappBody,
  };
}

export function renderTemplate(template: string, vars: TemplateVars): string {
  const fullVars = {
    ...vars,
    scheduleNotice: vars.scheduleNotice ?? formatScheduleNotice(vars.scheduledAt, vars.expiresAt),
  };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) =>
    k in fullVars ? fullVars[k as keyof TemplateVars] ?? "" : m,
  );
}

/**
 * Meta UTILITY template for candidate rejection on media-review Decline.
 * {{1}} candidate name. Brand is fixed RESILIENCESOFT (not org name).
 */
export const WHATSAPP_DECLINE_META_TEMPLATE = {
  name: "regarding_your_application_with_resiliencesoft",
  category: "UTILITY",
  language: "en",
  body: `Hi {{1}},

Thank you for your interest in joining RESILIENCESOFT and for taking the time to participate in our selection process. After careful consideration, we regret to inform you that we will not be moving forward with your profile for the current opportunity. However, we encourage you to stay connected with us and apply again for future opportunities that match your skills and experience. We appreciate your time and efforts and wish you all the very best for your future career endeavours.

We hope to connect with you again in the future!

Team RESILIENCESOFT`,
  example: ["Priya Sharma"],
};

export const DECLINE_EMAIL_SUBJECT = "Regarding Your Application with RESILIENCESOFT";

export const DECLINE_EMAIL_BODY = `Hi {{name}},

Thank you for your interest in joining RESILIENCESOFT and for taking the time to participate in our selection process. After careful consideration, we regret to inform you that we will not be moving forward with your profile for the current opportunity. However, we encourage you to stay connected with us and apply again for future opportunities that match your skills and experience. We appreciate your time and efforts and wish you all the very best for your future career endeavours.

We hope to connect with you again in the future!

Team RESILIENCESOFT`;

export function whatsappDeclineBodyVariables(name: string): string[] {
  return [name];
}

export function renderDeclineEmailText(name: string): string {
  return DECLINE_EMAIL_BODY.replace(/\{\{\s*name\s*\}\}/g, name);
}

/**
 * Meta UTILITY template when decline includes a candidate-facing reason.
 * {{1}} candidate name · {{2}} reason sentence(s).
 */
export const WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE = {
  name: "rejection_notice_with_reason",
  category: "UTILITY",
  language: "en",
  body: `Application Update

Hi {{1}}, Thank you for your interest in RESILIENCESOFT and for taking the time to apply. After careful consideration, we regret to inform you that we will not be moving forward with your application. {{2}} We encourage you to explore future opportunities that may be a better fit for your profile. Wishing you all the best,

RESILIENCESOFT Recruitment Team`,
  example: [
    "John Doe",
    "We have decided to move forward with candidates whose salary expectations align with our budget.",
  ],
};

export const DECLINE_WITH_REASON_EMAIL_SUBJECT = "Application Update";

export const DECLINE_WITH_REASON_EMAIL_BODY = `Application Update

Hi {{name}}, Thank you for your interest in RESILIENCESOFT and for taking the time to apply. After careful consideration, we regret to inform you that we will not be moving forward with your application. {{reason}} We encourage you to explore future opportunities that may be a better fit for your profile. Wishing you all the best,

RESILIENCESOFT Recruitment Team`;

export function whatsappDeclineWithReasonBodyVariables(name: string, reason: string): string[] {
  return [name, reason];
}

export function renderDeclineWithReasonEmailText(name: string, reason: string): string {
  return DECLINE_WITH_REASON_EMAIL_BODY.replace(/\{\{\s*name\s*\}\}/g, name).replace(
    /\{\{\s*reason\s*\}\}/g,
    reason,
  );
}

/** True when decline should use the with-reason notice templates. */
export function hasDeclineReason(reason?: string | null): boolean {
  return Boolean(reason?.trim());
}

/**
 * Meta UTILITY template for shortlist notice on media-review Approve.
 * WABA expects exactly 2 body_variables:
 * {{1}} candidate name
 * {{2}} next-round details (link + time) OR "na" when Round 2 not scheduled yet
 */
export const WHATSAPP_APPROVAL_META_TEMPLATE = {
  name: "candidate_next_round_selected",
  category: "UTILITY",
  language: "en",
  body: `Hi {{1}},

Congratulations!

We are pleased to inform you that you have successfully cleared the current round of our selection process and have been shortlisted for the next round.

Our team will share the further details and next steps with you shortly.

{{2}}

We appreciate your interest in RESILIENCESOFT and wish you all the best for the next round!

Team RESILIENCESOFT`,
  example: [
    "Priya Sharma",
    "Further details regarding your next round will be shared shortly.",
  ],
};

export const APPROVAL_EMAIL_SUBJECT = "Congratulations! You've Been Shortlisted – RESILIENCESOFT";

export const APPROVAL_EMAIL_BODY = `Hi {{name}},

Congratulations!

We are pleased to inform you that you have successfully cleared the current round of our selection process and have been shortlisted for the next round.

Our team will share the further details and next steps with you shortly.

{{details}}

We appreciate your interest in RESILIENCESOFT and wish you all the best for the next round!

Team RESILIENCESOFT`;

/**
 * {{2}} when Round 2 is not scheduled yet (Later path).
 * Meta requires a non-empty body var — use a human line, never literal "na".
 */
export const APPROVAL_NEXT_ROUND_PENDING =
  "Further details regarding your next round will be shared shortly.";

/** @deprecated Use APPROVAL_NEXT_ROUND_PENDING — kept so old imports compile. */
export const APPROVAL_NEXT_ROUND_NA = APPROVAL_NEXT_ROUND_PENDING;

/** Meta body_variables for approve: [{{1}} name, {{2}} next-round details | pending line]. */
export function whatsappApprovalBodyVariables(
  name: string,
  nextRoundDetails = APPROVAL_NEXT_ROUND_PENDING,
): string[] {
  const details =
    (nextRoundDetails || APPROVAL_NEXT_ROUND_PENDING).trim() || APPROVAL_NEXT_ROUND_PENDING;
  return [name, details.slice(0, 500)];
}

export function renderApprovalEmailText(
  name: string,
  nextRoundDetails = APPROVAL_NEXT_ROUND_PENDING,
): string {
  const details =
    (nextRoundDetails || APPROVAL_NEXT_ROUND_PENDING).trim() || APPROVAL_NEXT_ROUND_PENDING;
  return APPROVAL_EMAIL_BODY.replace(/\{\{\s*name\s*\}\}/g, name).replace(
    /\{\{\s*details\s*\}\}/g,
    details,
  );
}

/** Build {{2}} text after Round 2 is scheduled. */
export function formatApprovalNextRoundDetails(opts: {
  scheduledAt?: string | null;
  durationMin?: number | null;
  candidateLink: string;
}): string {
  const when = opts.scheduledAt
    ? formatDateTime(opts.scheduledAt)
    : "Time to be confirmed";
  const dur =
    opts.durationMin && opts.durationMin > 0 ? ` (${opts.durationMin} min)` : "";
  return `Next round: ${when}${dur}. Join: ${opts.candidateLink}`.slice(0, 500);
}

/** Fill Meta `{{1}}`…`{{n}}` for recruiter previews (client-safe). */
export function fillWhatsappTemplateBody(body: string, variables: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (m, i: string) => {
    const v = variables[Number(i) - 1];
    return v != null && String(v).length > 0 ? String(v) : m;
  });
}

/** Exact WhatsApp text for Approve shortlist ({{2}} = details or "na"). */
export function previewApprovalWhatsapp(
  name: string,
  nextRoundDetails = APPROVAL_NEXT_ROUND_PENDING,
): string {
  return fillWhatsappTemplateBody(
    WHATSAPP_APPROVAL_META_TEMPLATE.body,
    whatsappApprovalBodyVariables(name || "Candidate", nextRoundDetails),
  );
}

/**
 * Meta UTILITY template for any round outcome (cleared / not cleared) and, later, the
 * next-round details + joining link. Every message is built from three values:
 * {{1}} candidate name · {{2}} outcome line · {{3}} next steps (details + link, or a pending
 * line, or a not-cleared closing line). Meta rejects line breaks in a value, so {{2}} and
 * {{3}} are always single-line. Must match the approved WABA template exactly.
 */
export const WHATSAPP_NEXT_ROUND_UPDATE_META_TEMPLATE = {
  name: "next_round_update",
  // Approved by Meta as MARKETING for now. Switch back to "UTILITY" once Meta re-categorises it.
  category: "MARKETING",
  language: "en_US",
  body: `Hi {{1}},

{{2}}

{{3}}

We appreciate your time and interest in RESILIENCESOFT and wish you all the best for the future!

Team RESILIENCESOFT`,
  example: [
    "Priya Sharma",
    "Congratulations! You have cleared Round 1 of our selection process and have been shortlisted for the next round.",
    "Round: Technical Round 2 | Format: AI video interview | Duration: 45 minutes | Schedule: Sat, 2 Nov 2026, 10:00 AM IST | Join: https://app.example.com/i/invite/abc123",
  ],
};

/** Optional next-round info; each key is skipped when empty. */
export interface NextRoundInfo {
  roundName?: string | null;
  position?: string | null;
  format?: string | null;
  duration?: string | null;
  schedule?: string | null;
  link?: string | null;
}

export type RoundOutcome =
  | {
      kind: "passed";
      roundNumber: number;
      nextRound?: NextRoundInfo;
      /** Ready-made next-steps text; wins over `nextRound` (e.g. the text the recruiter already sees). */
      detailsText?: string | null;
    }
  | { kind: "not_passed"; roundNumber: number; reason?: string | null };

const ROUND_UPDATE_MAX_LEN = 1000;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

function nextRoundPairs(info: NextRoundInfo | undefined): [string, string][] {
  if (!info) return [];
  const pairs: [string, string | null | undefined][] = [
    ["Round", info.roundName],
    ["Position", info.position],
    ["Format", info.format],
    ["Duration", info.duration],
    ["Schedule", info.schedule],
  ];
  return pairs
    .map(([k, v]): [string, string] => [k, oneLine(v ?? "")])
    .filter(([, v]) => v.length > 0);
}

export const ROUND_UPDATE_NEXT_ROUND_PENDING =
  "We will share the details and joining link for your next round shortly.";
export const ROUND_UPDATE_NOT_PASSED_CLOSING =
  "We encourage you to apply again for future openings that match your skills and experience.";

function roundUpdateOutcomeLine(o: RoundOutcome): string {
  return o.kind === "passed"
    ? `Congratulations! You have cleared Round ${o.roundNumber} of our selection process and have been shortlisted for the next round.`
    : `Thank you for taking part in Round ${o.roundNumber}. After careful consideration, we regret to inform you that we will not be moving forward with your profile for this opportunity.`;
}

/** {{3}} for WhatsApp — always one line. */
function roundUpdateWhatsappDetails(o: RoundOutcome): string {
  if (o.kind === "not_passed") {
    const reason = oneLine(o.reason ?? "");
    return reason ? `${reason} ${ROUND_UPDATE_NOT_PASSED_CLOSING}` : ROUND_UPDATE_NOT_PASSED_CLOSING;
  }
  const custom = oneLine(o.detailsText ?? "");
  if (custom) return custom;
  const pairs = nextRoundPairs(o.nextRound).map(([k, v]) => `${k}: ${v}`);
  const link = oneLine(o.nextRound?.link ?? "");
  if (link) pairs.push(`Join: ${link}`);
  return pairs.length ? pairs.join(" | ") : ROUND_UPDATE_NEXT_ROUND_PENDING;
}

/** Meta body_variables: [{{1}} name, {{2}} outcome line, {{3}} next steps]. */
export function whatsappRoundUpdateBodyVariables(name: string, o: RoundOutcome): string[] {
  return [
    oneLine(name) || "there",
    roundUpdateOutcomeLine(o).slice(0, ROUND_UPDATE_MAX_LEN),
    roundUpdateWhatsappDetails(o).slice(0, ROUND_UPDATE_MAX_LEN),
  ];
}

export function previewRoundUpdateWhatsapp(name: string, o: RoundOutcome): string {
  return fillWhatsappTemplateBody(
    WHATSAPP_NEXT_ROUND_UPDATE_META_TEMPLATE.body,
    whatsappRoundUpdateBodyVariables(name || "Candidate", o),
  );
}

export function roundUpdateEmailSubject(o: RoundOutcome): string {
  return o.kind === "passed"
    ? `Congratulations! You've cleared Round ${o.roundNumber} – RESILIENCESOFT`
    : `Your Round ${o.roundNumber} update – RESILIENCESOFT`;
}

/** Email keeps real line breaks: bulleted round details, then the link under JOIN HERE. */
function roundUpdateEmailDetails(o: RoundOutcome): string {
  if (o.kind === "not_passed") return roundUpdateWhatsappDetails(o);
  const custom = oneLine(o.detailsText ?? "");
  if (custom) return custom;
  const pairs = nextRoundPairs(o.nextRound);
  const link = oneLine(o.nextRound?.link ?? "");
  if (!pairs.length && !link) return ROUND_UPDATE_NEXT_ROUND_PENDING;
  const parts: string[] = [];
  if (pairs.length) parts.push(`ROUND DETAILS\n${pairs.map(([k, v]) => `• ${k}: ${v}`).join("\n")}`);
  if (link) parts.push(`JOIN HERE\n${link}`);
  return parts.join("\n\n");
}

export function renderRoundUpdateEmailText(name: string, o: RoundOutcome): string {
  return `Hi ${oneLine(name) || "there"},

${roundUpdateOutcomeLine(o)}

${roundUpdateEmailDetails(o)}

We appreciate your time and interest in RESILIENCESOFT and wish you all the best for the future!

Team RESILIENCESOFT`;
}

/** Plain HTML — link stays inline text (no invite CTA button). */
export function roundUpdateEmailHtml(name: string, o: RoundOutcome): string {
  return noticeEmailHtml(renderRoundUpdateEmailText(name, o));
}

/** Exact WhatsApp text for Decline (with or without reason). */
export function previewDeclineWhatsapp(name: string, reason?: string | null): string {
  const who = name || "Candidate";
  if (hasDeclineReason(reason)) {
    return fillWhatsappTemplateBody(
      WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.body,
      whatsappDeclineWithReasonBodyVariables(who, reason!.trim()),
    );
  }
  return fillWhatsappTemplateBody(WHATSAPP_DECLINE_META_TEMPLATE.body, whatsappDeclineBodyVariables(who));
}

export type DeclineChannelOutcome = {
  status: "sent" | "failed" | "skipped";
  error?: string;
};

/** Alias used by approve + decline media-review notices. */
export type MediaReviewChannelOutcome = DeclineChannelOutcome;

function channelLabel(kind: "Email" | "WhatsApp", r: DeclineChannelOutcome): string {
  if (r.status === "sent") return `${kind} sent`;
  if (r.status === "skipped") return `${kind} skipped${r.error ? ` (${r.error})` : ""}`;
  return `${kind} failed${r.error ? ` (${r.error})` : ""}`;
}

/** Toast fragment; empty string if neither channel reported. */
export function formatDeclineDeliverySummary(
  email?: DeclineChannelOutcome,
  whatsapp?: DeclineChannelOutcome,
): string {
  const parts: string[] = [];
  if (email) parts.push(channelLabel("Email", email));
  if (whatsapp) parts.push(channelLabel("WhatsApp", whatsapp));
  return parts.join(" · ");
}

export const formatMediaReviewDeliverySummary = formatDeclineDeliverySummary;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function noticeEmailHtml(text: string): string {
  const paragraphs = escapeHtml(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px">${p.split("\n").join("<br>")}</p>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f9fafb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827;font-size:15px;line-height:1.55"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">${paragraphs}</div></body></html>`;
}

/** Plain rejection HTML — no invite CTA. */
export function declineEmailHtml(name: string): string {
  return noticeEmailHtml(renderDeclineEmailText(name));
}

/** Rejection HTML with candidate-facing reason — no invite CTA. */
export function declineWithReasonEmailHtml(name: string, reason: string): string {
  return noticeEmailHtml(renderDeclineWithReasonEmailText(name, reason));
}

/** Plain shortlist HTML — no invite CTA. */
export function approvalEmailHtml(
  name: string,
  nextRoundDetails = APPROVAL_NEXT_ROUND_PENDING,
): string {
  return noticeEmailHtml(renderApprovalEmailText(name, nextRoundDetails));
}

/** Incomplete follow-up email HTML — link stays as plain text (no invite CTA button). */
export function followupEmailHtml(v: FollowupTemplateVars, timeZone?: string): string {
  return noticeEmailHtml(renderFollowupEmailText(v, timeZone));
}

/** Plain-text body → simple, spam-filter-friendly HTML with a CTA button. */
export function emailHtml(body: string, vars: TemplateVars): string {
  const fullVars = {
    ...vars,
    scheduleNotice: vars.scheduleNotice ?? formatScheduleNotice(vars.scheduledAt, vars.expiresAt),
  };
  const text = renderTemplate(body, fullVars);
  const link = escapeHtml(fullVars.link);
  const button = `<p style="margin:24px 0"><a href="${link}" style="background:#111827;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">Start interview</a></p><p style="margin:0 0 16px;font-size:12px;color:#6b7280;word-break:break-all">Or copy this link: ${link}</p>`;
  const para = (lines: string[]) =>
    lines.length
      ? `<p style="margin:0 0 16px">${lines.join("<br>").split(link).join(`<a href="${link}">${link}</a>`)}</p>`
      : "";
  // A line holding only the link becomes the CTA button; other links stay inline.
  const paragraphs = escapeHtml(text)
    .split(/\n{2,}/)
    .map((p) => {
      const out: string[] = [];
      let buf: string[] = [];
      for (const line of p.split("\n")) {
        if (line.trim() === link) {
          out.push(para(buf), button);
          buf = [];
        } else {
          buf.push(line);
        }
      }
      out.push(para(buf));
      return out.join("");
    })
    .join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f9fafb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827;font-size:15px;line-height:1.55"><div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">${paragraphs}</div></body></html>`;
}
