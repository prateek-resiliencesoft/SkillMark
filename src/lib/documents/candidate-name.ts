/**
 * Shared rules for choosing a candidate name from a CV.
 *
 * PDF extraction injects `<!-- page N -->` markers, and many resumes also
 * print "Page 1" as a header/footer or use a generic file/title ("Resume",
 * "Microsoft Word - …"). Those strings must never be stored as the name.
 */
export function stripPageDecorations(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    // Bangless twin some UIs/logs show: `<--page1-->` / `<-- page 1 -->`
    .replace(/<\s*--\s*page\s*\d+\s*--\s*>/gi, "")
    .replace(/^\s*page\s+\d+(?:\s*(?:of|\/)\s*\d+)?\s*$/gim, "")
    .replace(/^\s*-{1,3}\s*\d+\s*(?:of|\/)\s*\d+\s*-{1,3}\s*$/gim, "")
    .replace(/^\s*\d+\s*(?:of|\/)\s*\d+\s*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const JUNK_EXACT = new Set(
  [
    "untitled",
    "document",
    "resume",
    "cv",
    "curriculum vitae",
    "curriculum vitae (cv)",
    "biodata",
    "bio data",
    "bio-data",
    "confidential",
    "personal details",
    "personal information",
    "personal profile",
    "contact",
    "contact information",
    "contact details",
    "contact me",
    "profile",
    "professional profile",
    "objective",
    "career objective",
    "career summary",
    "summary",
    "professional summary",
    "about me",
    "about",
    "work experience",
    "experience",
    "education",
    "skills",
    "technical skills",
    "declaration",
    "references",
    "projects",
    "certifications",
    "achievements",
    "internships",
    "languages",
    "hobbies",
    "address",
    "phone",
    "email",
    "name",
    "date of birth",
    "dob",
    "nationality",
    "gender",
    "father",
    "mother",
    "marital status",
  ].map((s) => s.toLowerCase()),
);

const JOB_TITLE =
  /^(?:(?:senior|junior|lead|principal|staff|associate|assistant|chief)\s+)?(?:software|full[\s-]?stack|front[\s-]?end|back[\s-]?end|data|product|project|human resources|business|marketing|sales|quality|technical|devops|cloud)?\s*(?:engineer|developer|programmer|manager|analyst|consultant|intern|designer|architect|specialist|executive|officer|director|founder|student|graduate|fresher)s?(?:\s*[-|/].*)?$/i;

/** Words that belong to job roles, projects, companies, or CV sections — never a person's name. */
const NON_NAME_WORD =
  /\b(?:tutor|tuitior|tuition|teacher|lecturer|professor|trainer|instructor|recruiter|coordinator|intern|internship|internships|trainee|fresher|freelancer|freelance|developer|engineer|programmer|designer|architect|manager|director|executive|specialist|consultant|analyst|officer|accountant|counsell?or|telecaller|receptionist|supervisor|technician|operator|clerk|representative|portfolio|brochure|proposal|presentation|assignment|project|projects|growth|marketing|digital|strategy|analytics|management|operations|development|solutions|services|consulting|technologies|technology|systems|enterprise|industries|software|hardware|database|devops|frontend|backend|fullstack|recruitment|hiring|sourcing|payroll|finance|accounting|banking|logistics|customer|support|sales|business|corporate|company|pvt|ltd|llc|inc|llp|limited|private|academy|institute|university|college|school|hospital|clinic|agency|ventures|bachelor|master|diploma|degree|btech|mtech|mba|bba|bca|mca|pgdca|phd|graduation|postgraduate|undergraduate|certification|certifications|certificate|course|courses|training|workshop|seminar|experience|education|skills|summary|objective|profile|contact|address|declaration|references|achievements|awards|hobbies|interests|languages|strengths|competencies|responsibilities|employment|career|qualification|qualifications|academics|extracurricular|personal|professional|technical|overview|highlights|introduction|resume|curriculum|vitae|biodata)\b/i;

/** Multi-word non-name phrases (e.g. "E-commerce Growth Case Study", "Home Tutor", "Social Media"). */
const NON_NAME_PHRASE =
  /\b(?:case[\s-]+study|e[\s-]?commerce|social[\s-]+media|full[\s-]+stack|front[\s-]+end|back[\s-]+end|work[\s-]+from[\s-]+home|home[\s-]+(?:tutor|tuitior|tuition|address|science|based|office|care|maker)|self[\s-]+employed|data[\s-]+entry|supply[\s-]+chain|human[\s-]+resources|cover[\s-]+letter|work[\s-]+history|part[\s-]+time|full[\s-]+time)\b/i;

const NAME_WORD = /^[\p{L}][\p{L}.''’\u0900-\u097F-]*\.?$/u;

export function isPlausiblePersonName(raw: string | null | undefined): boolean {
  if (!raw) return false;
  if (/<!--/.test(raw) || /-->/.test(raw) || /<\s*--/.test(raw)) return false;
  const s = raw.replace(/\s+/g, " ").trim();
  if (s.length < 2 || s.length > 80) return false;
  if (/@/.test(s) || /https?:\/\//i.test(s)) return false;
  if (/^page\s*\d+(?:\s*(?:of|\/|-)\s*\d+)?$/i.test(s)) return false;
  if (/^\d+\s*(?:of|\/)\s*\d+$/i.test(s)) return false;
  if (/^-+\s*\d+\s*(?:of|\/)\s*\d+\s*-+$/i.test(s)) return false;
  if (/\.(pdf|docx?|txt|md|rtf|pages)$/i.test(s)) return false;
  if (/^microsoft\s+word\b/i.test(s)) return false;
  if (JUNK_EXACT.has(s.toLowerCase())) return false;
  if (JOB_TITLE.test(s)) return false;
  if (NON_NAME_PHRASE.test(s) || NON_NAME_WORD.test(s)) return false;
  const letters = s.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return false;
  const words = s.split(/\s+/);
  if (words.length > 5) return false;
  return words.every((w) => NAME_WORD.test(w));
}

export function prettifyName(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (!letters) return t;
  const uniform = letters === letters.toUpperCase() || letters === letters.toLowerCase();
  if (!uniform) return t;
  return t.split(" ").map(titleCaseWord).join(" ");
}

function titleCaseWord(w: string): string {
  if (!w) return w;
  if (/^[A-Za-z]\.$/.test(w)) return w.toUpperCase();
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

const EMAIL_LINE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const NAME_LABEL = /^(?:full\s+|candidate\s+)?name\s*[:\-–—]\s*(.+)$/i;
const UNTRUSTED_BEGIN = /<<<\s*BEGIN_UNTRUSTED_CV\s*>>>/i;
const UNTRUSTED_END = /<<<\s*END_UNTRUSTED_CV\s*>>>/i;

function unwrapCvText(source: string): string {
  let t = source;
  const start = t.search(UNTRUSTED_BEGIN);
  if (start >= 0) {
    const after = t.indexOf("\n", start);
    t = after >= 0 ? t.slice(after + 1) : "";
  }
  const end = t.search(UNTRUSTED_END);
  if (end >= 0) t = t.slice(0, end);
  return t;
}

function matchesEmailHint(name: string, email: string | null | undefined): boolean {
  if (!email || !email.includes("@")) return false;
  const local = (email.split("@")[0]?.split("+")[0] ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (local.length < 3) return false;
  const words = name
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z]/g, ""))
    .filter((w) => w.length >= 2);
  if (!words.length) return false;
  // Direct token match (e.g. "bhavesh" in "bhaveshhubbazzar", "das" in "adas7918").
  if (words.some((w) => w.length >= 3 && local.includes(w))) return true;
  // First initial + surname (e.g. "Abhishek Das" → "adas" in "adas7918").
  if (words.length >= 2) {
    const first = words[0]!;
    const last = words[words.length - 1]!;
    if (last.length >= 3 && local.startsWith(`${first[0]}${last}`)) return true;
    if (first.length >= 3 && local.startsWith(`${first}${last[0]}`)) return true;
  }
  return false;
}

function matchesFileNameHint(name: string, fileName: string | null | undefined): boolean {
  const fromFile = nameFromFileName(fileName);
  if (!fromFile) return false;
  const fileWords = new Set(
    fromFile
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
  if (!fileWords.size) return false;
  return name
    .toLowerCase()
    .split(/\s+/)
    .some((w) => w.length >= 3 && fileWords.has(w));
}

/** First usable person name in already-extracted CV text. */
export function firstPlausibleNameFromSource(
  source: string,
  hints?: { email?: string | null; fileName?: string | null },
): string | null {
  const lines = stripPageDecorations(unwrapCvText(source))
    .split(/\n/)
    .map((l) => l.replace(/^#+\s*/, "").replace(/[*_`]+/g, "").trim())
    .filter(Boolean);

  let best: { name: string; score: number } | null = null;
  const window = lines.slice(0, 25);

  for (let i = 0; i < window.length; i++) {
    const line = window[i]!;
    if (EMAIL_LINE.test(line)) continue;

    // Split multi-column / inline contact lines BEFORE rejecting digits or emails.
    const segments = line.split(/[|,•·]/).map((seg) => seg.trim()).filter(Boolean);
    for (const seg of segments) {
      if (EMAIL_LINE.test(seg) || /https?:\/\//i.test(seg) || /\d{6,}/.test(seg)) continue;

      const labelMatch = NAME_LABEL.exec(seg);
      const rawCandidate = (labelMatch ? labelMatch[1] : seg)
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const pretty = prettifyName(rawCandidate);
      if (!isPlausiblePersonName(pretty)) continue;

      const wordCount = pretty.split(/\s+/).length;
      let score = 25 - i;
      if (labelMatch) score += 100;
      if (matchesEmailHint(pretty, hints?.email)) score += 80;
      if (matchesFileNameHint(pretty, hints?.fileName)) score += 50;
      if (wordCount >= 2 && wordCount <= 3) score += 10;

      if (!best || score > best.score) best = { name: pretty, score };
    }
  }
  return best?.name ?? null;
}

const GENERIC_EMAIL_LOCAL = new Set([
  "info",
  "hr",
  "admin",
  "contact",
  "mail",
  "official",
  "apply",
  "career",
  "careers",
  "jobs",
  "resume",
  "cv",
  "hello",
  "hi",
  "me",
  "user",
  "noreply",
  "no-reply",
  "team",
]);

export function nameFromEmailLocalPart(email: string | null | undefined): string | null {
  if (!email || !email.includes("@")) return null;
  const local = email.split("@")[0]?.split("+")[0] ?? "";
  const stripped = local.replace(/\d+$/g, "");
  const parts = stripped
    .split(/[._-]+/)
    .map((p) => p.trim())
    .filter((p) => p && !GENERIC_EMAIL_LOCAL.has(p.toLowerCase()) && !/^\d+$/.test(p));
  if (!parts.length || parts.length > 4) return null;
  const name = prettifyName(parts.join(" "));
  return isPlausiblePersonName(name) ? name : null;
}

const FILE_JUNK =
  /^(resume|cv|curriculum|vitae|biodata|bio-data|updated|update|final|copy|draft|new|old|latest|scan|scanned|doc|document|untitled|microsoft|word|v\d+|ver\d+|\(\d+\))$/i;

/** Hex/uuid fragment in storage upload names: `{Name}-{uuid}.pdf`. */
const UUID_FRAGMENT = /^[0-9a-f]{4,}$/i;

export function nameFromFileName(fileName: string | null | undefined): string | null {
  if (!fileName) return null;
  const base = fileName.split(/[/\\]/).pop() ?? fileName;
  const withoutExt = base.replace(/\.(pdf|docx?|txt|md|rtf|pages)$/i, "");
  const cleaned = withoutExt
    .replace(/^microsoft\s+word\s*-\s*/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const parts: string[] = [];
  for (const p of cleaned.split(" ")) {
    if (!p || FILE_JUNK.test(p) || /^\d+$/.test(p)) continue;
    // Stop before uuid / object-id tails: `Priya_Nair-a1b2c3d4-….pdf` → "Priya Nair".
    if (UUID_FRAGMENT.test(p) && /\d/.test(p)) break;
    parts.push(p);
  }
  if (!parts.length) return null;
  const name = prettifyName(parts.join(" "));
  return isPlausiblePersonName(name) ? name : null;
}

export type NameSource = "provided" | "text" | "email" | "fileName";

export function resolveCandidateName(opts: {
  candidate?: string | null;
  source?: string | null;
  email?: string | null;
  fileName?: string | null;
}): { name: string | null; source: NameSource | null } {
  const providedRaw = opts.candidate?.trim() || null;
  const provided = providedRaw ? prettifyName(providedRaw) : null;
  if (provided && isPlausiblePersonName(provided)) return { name: provided, source: "provided" };
  const fromText = opts.source
    ? firstPlausibleNameFromSource(opts.source, { email: opts.email, fileName: opts.fileName })
    : null;
  const fromFile = nameFromFileName(opts.fileName);
  // If the filename matches the email local part while the extracted text line doesn't, prefer the filename.
  if (fromFile && matchesEmailHint(fromFile, opts.email) && (!fromText || !matchesEmailHint(fromText, opts.email))) {
    return { name: fromFile, source: "fileName" };
  }
  if (fromText) return { name: fromText, source: "text" };
  const fromEmail = nameFromEmailLocalPart(opts.email);
  if (fromEmail) return { name: fromEmail, source: "email" };
  if (fromFile) return { name: fromFile, source: "fileName" };
  return { name: null, source: null };
}

/** True when a stored candidate name looks like a page marker or other placeholder. */
export function isJunkStoredName(name: string | null | undefined): boolean {
  if (!name || !name.trim()) return true;
  const t = name.trim();
  // Raw HTML comment / page marker even if other checks somehow pass.
  if (/<!--/.test(t) || /-->/.test(t) || /<\s*--/.test(t)) return true;
  if (/^page\s*\d+(?:\s*(?:of|\/|-)\s*\d+)?$/i.test(t)) return true;
  return !isPlausiblePersonName(prettifyName(t)) && !isPlausiblePersonName(t);
}

/**
 * Batch interviews store `"{role title} · {candidateName}"`. If the name was a
 * PDF page marker, strip that junk suffix for display (and repair scripts).
 */
export function cleanInterviewTitle(title: string | null | undefined): string {
  if (!title?.trim()) return "";
  const raw = title.trim();
  // Drop any embedded page comments anywhere in the title.
  let t = raw.replace(/<!--[\s\S]*?-->/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/\s*[·•]\s*$/g, "").trim();

  const parts = t.split(/\s*[·•]\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return t || raw.replace(/<!--[\s\S]*?-->/g, "").trim();

  const head = parts.slice(0, -1).join(" · ");
  const tail = parts[parts.length - 1]!;
  if (isJunkStoredName(tail)) return head || t;
  return t;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function endsWithPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  if (!h.endsWith(n)) return false;
  if (h.length === n.length) return true;
  const prevChar = h[h.length - n.length - 1]!;
  return /[\s,.:;·•\-–—(/]/.test(prevChar);
}

/**
 * Clean interview title for spoken AI prompts and batch title deduplication.
 * Reuses `cleanInterviewTitle`, strips trailing `· <candidateName>`, collapses
 * repeated segments (`X · X` or `X, X`), removes `<role> at <name>` when the
 * candidate name is known, strips `·`/`•` separators, and never returns empty
 * for a non-empty input.
 */
export function spokenInterviewTitle(
  title: string | null | undefined,
  candidateName?: string | null,
): string {
  const raw = (title ?? "").trim();
  if (!raw) return "";

  const cleaned = cleanInterviewTitle(raw);
  const rawParts = cleaned
    .split(/\s*[·•]\s*/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const parts: string[] = [];
  for (const p of rawParts) {
    const prev = parts[parts.length - 1];
    if (prev && prev.toLowerCase() === p.toLowerCase()) continue;
    parts.push(p);
  }

  const normName = candidateName?.replace(/\s+/g, " ").trim() ?? "";

  while (parts.length >= 2) {
    const tail = parts[parts.length - 1]!;
    const prev = parts[parts.length - 2]!;
    if (normName && tail.toLowerCase() === normName.toLowerCase()) {
      parts.pop();
      continue;
    }
    if (endsWithPhrase(prev, tail)) {
      parts.pop();
      continue;
    }
    break;
  }

  let out = parts.join(" ").replace(/\s+/g, " ").trim();

  // Collapse repeated trailing comma phrase ("X, X" or "... at Name, Name").
  const commaIdx = out.lastIndexOf(",");
  if (commaIdx > 0) {
    const before = out.slice(0, commaIdx).trim();
    const after = out.slice(commaIdx + 1).trim();
    if (after && endsWithPhrase(before, after)) {
      out = before;
    }
  }

  if (normName) {
    const namePattern = normName.split(/\s+/).map(escapeRegExp).join("\\s+");
    const suffixRe = new RegExp(`(?:\\s+(?:at|for)\\s+|\\s*[-–—:,]\\s*)${namePattern}$`, "i");
    out = out.replace(suffixRe, "").trim();
  }

  out = out.replace(/[·•]+/g, " ").replace(/\s+/g, " ").trim();
  return out || raw;
}

/** Resolve a usable person name for batch create; never returns page-marker junk. */
export function sanitizeContactName(opts: {
  name?: string | null;
  source?: string | null;
  email?: string | null;
  fileName?: string | null;
}): string | null {
  const resolved = resolveCandidateName({
    candidate: opts.name,
    source: opts.source,
    email: opts.email,
    fileName: opts.fileName,
  });
  if (resolved.name && !isJunkStoredName(resolved.name)) return resolved.name;
  return null;
}
