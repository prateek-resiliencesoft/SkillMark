/**
 * Shape list rows for the browser: score-only insights, message counts, and a tiny
 * profile summary. Never ships the CV text or the full AI report in a list.
 */

type Json = Record<string, unknown>;

const LABEL_MAX = 160;

function clip(v: unknown): string | undefined {
  return typeof v === "string" && v ? v.slice(0, LABEL_MAX) : undefined;
}

function compactEvals(list: unknown, keys: readonly string[]): Json[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((raw) => {
    const e = (raw && typeof raw === "object" ? raw : {}) as Json;
    const out: Json = { score: e.score ?? null };
    if (e.excludeFromScore === true) out.excludeFromScore = true;
    for (const k of keys) {
      const v = clip(e[k]);
      if (v) out[k] = v;
    }
    return out;
  });
}

/** Compact insights from the JSON-path columns in SESSION_LIST_COLUMNS (or a full insights object). */
export function compactListInsights(source: Json | null | undefined): Json | null {
  if (!source || typeof source !== "object") return null;
  const full = (source.insights && typeof source.insights === "object" && !Array.isArray(source.insights)
    ? source.insights
    : null) as Json | null;
  const q = full ? full.questionEvaluations : source.listQuestionEvals;
  const c = full ? full.criteriaEvaluations : source.listCriteriaEvals;
  const code = full ? full.codeEvaluations : source.listCodeEvals;
  const capture = full ? full.captureFailure : source.listCaptureFailure;
  const out: Json = {};
  const qe = compactEvals(q, ["question"]);
  const ce = compactEvals(c, ["name"]);
  const ke = compactEvals(code, ["snippetLabel", "question", "language"]);
  if (qe) out.questionEvaluations = qe;
  if (ce) out.criteriaEvaluations = ce;
  if (ke) out.codeEvaluations = ke;
  if (capture) out.captureFailure = true;
  return Object.keys(out).length ? out : null;
}

/** messages(count) embed → number (also accepts legacy messages(id) arrays). */
export function listMessageCount(messages: unknown): number {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  const first = messages[0] as Json | null;
  if (first && typeof first.count === "number" && messages.length === 1) return first.count;
  return messages.length;
}

const SESSION_LIST_SCRATCH = [
  "listQuestionEvals",
  "listCriteriaEvals",
  "listCodeEvals",
  "listCaptureFailure",
  "messages",
  "themes",
  "insights",
] as const;

/** Session row for a list: compact insights + `_count.messages`. */
export function compactListSession<T extends Json | null | undefined>(s: T): T {
  if (!s || typeof s !== "object") return s;
  const hasMessages = "messages" in s;
  const insights = compactListInsights(s);
  const out: Json = { ...s };
  for (const k of SESSION_LIST_SCRATCH) delete out[k];
  out.insights = insights;
  if (hasMessages) out._count = { messages: listMessageCount((s as Json).messages) };
  return out as T;
}

const CANDIDATE_LIST_SCRATCH = [
  "profile",
  "profileCvPath",
  "profileFileName",
  "profileHeadline",
  "profileTechStack",
  "profileYears",
  "profileReviewFlags",
  "profileProjects",
  "tailoredQuestions",
  "inviteMessages",
  "revokedInviteTokens",
] as const;

/**
 * Candidate row for a list. `profile` becomes a small summary (never resumeMarkdown);
 * `hasResume` replaces the client-side CV-text check.
 */
export function compactListCandidate<T extends Json>(c: T): T {
  const full = (c.profile && typeof c.profile === "object" ? c.profile : null) as Json | null;
  const pick = (alias: string, key: string) => (alias in c ? c[alias] : full?.[key]);
  const cvPath = pick("profileCvPath", "cvPath");
  const fileName = pick("profileFileName", "fileName");
  const projects = pick("profileProjects", "projects");
  const summary: Json = {};
  if (typeof fileName === "string" && fileName) summary.fileName = fileName;
  if (typeof cvPath === "string" && cvPath) summary.hasCvFile = true;
  const headline = pick("profileHeadline", "headline");
  if (typeof headline === "string" && headline) summary.headline = headline.slice(0, 300);
  const tech = pick("profileTechStack", "techStack");
  if (Array.isArray(tech)) summary.techStack = tech.filter((t) => typeof t === "string").slice(0, 30);
  const years = pick("profileYears", "totalExperienceYears");
  if (typeof years === "number") summary.totalExperienceYears = years;
  const flags = pick("profileReviewFlags", "reviewFlags");
  if (Array.isArray(flags)) summary.reviewFlags = flags.slice(0, 20);
  if (Array.isArray(projects)) summary.projects = projects.map(() => ({}));
  const resumeText = full?.resumeMarkdown;
  const hasResume =
    !!(typeof cvPath === "string" && cvPath) ||
    !!(typeof fileName === "string" && fileName) ||
    (typeof resumeText === "string" && resumeText.trim().length > 0);

  if (Object.keys(summary).length) {
    if (!summary.techStack) summary.techStack = [];
    if (!summary.projects) summary.projects = [];
  }
  const out: Json = { ...c };
  for (const k of CANDIDATE_LIST_SCRATCH) delete out[k];
  out.profile = Object.keys(summary).length ? summary : null;
  out.hasResume = hasResume;
  if (c.session && typeof c.session === "object") out.session = compactListSession(c.session as Json);
  return out as T;
}
