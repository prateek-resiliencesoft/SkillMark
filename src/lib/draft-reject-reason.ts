import { normalizeRejectTags, rejectTagLabel } from "@/lib/reject-tags";

const MAX_REASON = 1000;

/** Soft candidate-facing pools when org AI keys are down (quota / 503). */
const TAG_FALLBACK_POOL: Record<string, string[]> = {
  cheating: [
    "Thank you for completing the assessment. After review, we identified irregular activity during the process that raised assessment integrity concerns, so we will not be moving forward with your application for this role.",
    "Thank you for your time in the interview. We noted irregular activity that prevented us from treating the assessment as fully reliable, so we will not be moving forward with your application at this time.",
    "Thank you for participating. Following our review, assessment integrity concerns related to irregular activity mean we will not be moving forward with your application for this role.",
  ],
  low_score: [
    "Thank you for taking the time to complete the assessment. Your overall results did not meet the threshold required for this role at this time, so we will not be moving forward with your application.",
    "Thank you for interviewing with us. After reviewing your results, we will not be moving forward because they did not meet the bar for this role at this time.",
  ],
  incomplete: [
    "Thank you for your interest. The interview was incomplete, so we are unable to evaluate your application fully and will not be moving forward at this time.",
    "Thank you for starting the interview. Because the session was incomplete, we cannot complete our evaluation and will not be moving forward at this time.",
  ],
  integrity: [
    "Thank you for completing the assessment. We identified concerns related to assessment integrity during the process, so we will not be moving forward with your application.",
    "Thank you for your time. After review, assessment integrity concerns mean we will not be moving forward with your application for this role.",
  ],
  culture_fit: [
    "Thank you for interviewing with us. After careful consideration, we are moving forward with candidates whose profiles more closely match our current team needs.",
    "Thank you for your interest. We decided to continue with candidates whose overall profile is a closer match for this team's needs at this time.",
  ],
  other: [
    "Thank you for your interest in this opportunity. After careful review, we will not be moving forward with your application at this time. We wish you every success in your search.",
    "Thank you for applying. After careful consideration, we will not be moving forward with your application at this time, and we wish you the best in your search.",
  ],
};

const TAG_THEME: Record<string, string> = {
  cheating:
    "Required theme: irregular activity / assessment integrity concerns. Soft and non-accusatory. Never say cheat, cheating, fraud, or accuse the candidate.",
  integrity:
    "Required theme: assessment integrity concerns. Soft and non-accusatory. Never say cheat, cheating, fraud, or accuse the candidate.",
  low_score: "Required theme: results / score threshold for the role.",
  incomplete: "Required theme: the interview was incomplete.",
  culture_fit: "Required theme: profile / team needs match.",
  other: "Required theme: general polite decline; rely on rough notes when present.",
};

function pickFallbackLine(tag: string, previousReason: string): string {
  const pool =
    TAG_FALLBACK_POOL[tag] ??
    [
      `Thank you for your interest. We noted concerns related to ${rejectTagLabel(tag).toLowerCase()}, so we will not be moving forward with your application.`,
    ];
  const alt = pool.find((line) => line !== previousReason);
  return alt ?? pool[0]!;
}

export function parseDraftRejectReasonInput(input: {
  draft?: string;
  tags?: string[];
  previousReason?: string;
}): { draft: string; tags: string[]; previousReason: string } {
  const draft = (input.draft ?? "").trim().slice(0, MAX_REASON);
  const previousReason = (input.previousReason ?? "").trim().slice(0, MAX_REASON);
  const tags = normalizeRejectTags(input.tags ?? []);
  if (!draft && tags.length === 0 && !previousReason) {
    throw new Error("Provide a reason draft and/or tags");
  }
  return { draft, tags, previousReason };
}

export function buildDraftRejectReasonPrompt(
  draft: string,
  tags: string[],
  previousReason = "",
): string {
  const tagLine = tags.length
    ? `Tags (use as theme, do not quote ids): ${tags.map((t) => rejectTagLabel(t)).join(", ")}`
    : "Tags: (none)";
  const themeLines =
    tags.length > 0
      ? tags
          .map(
            (t) =>
              TAG_THEME[t] ??
              `Required theme: soft high-level reason from “${rejectTagLabel(t)}” (do not invent harsh detail).`,
          )
          .join("\n")
      : "Required theme: polish the rough notes / previous text into a polite decline.";
  const draftLine = draft
    ? `Rough notes from recruiter (polish into final copy; do not copy unfinished fragments):\n${draft}`
    : "Rough notes: (none — write a complete polite reason from the tags / previous text)";
  const previousLine = previousReason
    ? `Previous candidate-facing reason (rewrite with the SAME meaning and required theme, but DIFFERENT wording — not a near-copy):\n${previousReason}`
    : "Previous reason: (none)";

  return `You write the rejection reason that a candidate will read in their rejection notice email/WhatsApp.

Rules:
- Output ONLY the finished reason text. No greeting, sign-off, subject line, quotes, labels, or markdown.
- Polite, clear, and professional. No insults, blame, accusations, or invented personal details.
- You must honor the required theme(s) below. Do not drift into a generic culture-fit decline when the theme is integrity / irregular activity / score / incomplete.
- Write 2–3 COMPLETE sentences that each end with a period (or ? / !). Never stop mid-sentence or mid-word.
- Target length: 180–420 characters. Must be at least 120 characters. Do not exceed 500 characters.
- Briefly thank them, state the decision clearly, and give the soft theme-appropriate reason.
- Suitable to stand alone after notifying them we will not move forward.

${themeLines}
${tagLine}
${draftLine}
${previousLine}`;
}

/**
 * Drop a trailing truncated clause so the UI never shows mid-sentence cutoffs
 * like "your final score did".
 */
export function finalizeDraftRejectReason(raw: string): string {
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .trim()
    .replace(/^["'`]|["'`]$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, MAX_REASON);

  if (!text) return "";

  if (!/[.!?]$/.test(text)) {
    const lastStop = Math.max(text.lastIndexOf("."), text.lastIndexOf("!"), text.lastIndexOf("?"));
    if (lastStop >= 80) {
      text = text.slice(0, lastStop + 1).trim();
    }
  }

  return text.slice(0, MAX_REASON);
}

/**
 * Local draft when every AI key fails. Prefer the recruiter's typed text;
 * otherwise compose from known reject tags.
 */
export function fallbackDraftRejectReason(
  draft: string,
  tags: string[],
  previousReason = "",
): string {
  const cleaned = finalizeDraftRejectReason(draft);
  if (cleaned.length >= 40 && /[.!?]$/.test(cleaned) && cleaned !== previousReason) {
    return cleaned;
  }
  if (cleaned.length >= 40 && cleaned !== previousReason) {
    // Recruiter typed something incomplete — still prefer it over ignoring them,
    // but append a closing sentence so the notice is not a fragment.
    return `${cleaned.replace(/[.!?,;:\s]+$/, "")}. We will not be moving forward with your application at this time.`.slice(
      0,
      MAX_REASON,
    );
  }
  const lines = tags.map((t) => pickFallbackLine(t, previousReason)).filter(Boolean);
  const unique = [...new Set(lines)].slice(0, 2);
  const joined = unique.join(" ") || pickFallbackLine("other", previousReason);
  return finalizeDraftRejectReason(joined);
}

export const DRAFT_REJECT_REASON_MAX = MAX_REASON;
