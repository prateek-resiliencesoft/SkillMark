import { createHash } from "node:crypto";
import { textsOverlap } from "@/lib/question-conditions";
import { isIntroQuestion } from "@/lib/question-order";
import type { GeneratedInterview, GeneratedQuestion } from "./types";

/**
 * Batch candidate generation, fast path (pure helpers + in-process cache).
 *
 * The role-level interview (title, criteria, settings, shared role questions)
 * is generated once per batch without any CV and reused; each candidate only
 * needs a small call for a few CV-tailored questions. Premade / bank questions
 * and the intro are merged afterwards by finalizeGeneratedQuestions.
 */

/** Bump when the shared prompt / template shape changes so stored templates miss. */
export const BATCH_TEMPLATE_VERSION = 1;

/** Private key inside interview_batches.settings (never shown in the UI). */
export const GENERATION_TEMPLATE_SETTINGS_KEY = "generationTemplate";

export interface BatchTemplateKeyInput {
  roleDescription?: string | null;
  jobDescription?: string | null;
  durationMinutes?: number | null;
  language?: string | null;
  interviewType?: string | null;
  premade?: { text: string; type?: string; sectionName?: string; description?: string }[] | null;
}

/** Hash of every input the shared prompt depends on: any settings change misses. */
export function batchTemplateKey(input: BatchTemplateKeyInput): string {
  const canonical = JSON.stringify([
    BATCH_TEMPLATE_VERSION,
    (input.roleDescription ?? "").trim(),
    (input.jobDescription ?? "").trim(),
    input.durationMinutes ?? null,
    input.language ?? null,
    input.interviewType ?? null,
    (input.premade ?? []).map((q) => [q.text.trim(), q.type ?? null, q.sectionName ?? null, q.description ?? null]),
  ]);
  return createHash("sha256").update(canonical).digest("hex").slice(0, 32);
}

/** CV-specific questions per candidate, by interview length. */
export function tailoredQuestionCount(durationMinutes?: number | null): number {
  const m = durationMinutes ?? 20;
  if (m <= 15) return 3;
  if (m <= 30) return 4;
  return 5;
}

/** Shared role questions (inclusive range) so shared + tailored ≈ the old 5-15 set. */
export function sharedQuestionRange(durationMinutes?: number | null): [number, number] {
  const m = durationMinutes ?? 20;
  if (m <= 15) return [3, 4];
  if (m <= 30) return [4, 6];
  if (m <= 60) return [6, 9];
  return [8, 10];
}

function hasText(q: unknown): q is GeneratedQuestion {
  return !!q && typeof q === "object" && typeof (q as { text?: unknown }).text === "string" && !!(q as { text: string }).text.trim();
}

/** Keep only usable questions (non-empty text). */
export function cleanQuestions(raw: unknown): GeneratedQuestion[] {
  return Array.isArray(raw) ? raw.filter(hasText) : [];
}

/** Validate a model's shared-template reply; null when unusable. */
export function parseSharedInterview(raw: unknown): GeneratedInterview | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as GeneratedInterview;
  const questions = cleanQuestions(o.questions);
  if (!questions.length || typeof o.title !== "string" || !o.title.trim()) return null;
  return { ...o, questions };
}

/** Tailored reply: `{ "questions": [...] }` (or a bare array). */
export function parseTailoredQuestions(raw: unknown): GeneratedQuestion[] {
  if (Array.isArray(raw)) return cleanQuestions(raw);
  return cleanQuestions((raw as { questions?: unknown } | null)?.questions);
}

/**
 * Shared role questions + this candidate's tailored ones. Tailored questions
 * that are intros or reword a shared/earlier tailored question are dropped.
 * Tailored go before the shared wrap-up (the shared set ends with one).
 * Returns a fresh object — the cached template is never mutated.
 */
export function mergeSharedAndTailored(shared: GeneratedInterview, tailored: GeneratedQuestion[]): GeneratedInterview {
  const base = structuredClone(shared);
  const sharedQs = cleanQuestions(base.questions);
  const kept: GeneratedQuestion[] = [];
  for (const q of cleanQuestions(structuredClone(tailored))) {
    if (isIntroQuestion(q.text)) continue;
    if ([...sharedQs, ...kept].some((s) => textsOverlap(s.text, q.text))) continue;
    kept.push(q);
  }
  const merged = sharedQs.length >= 2
    ? [...sharedQs.slice(0, -1), ...kept, sharedQs[sharedQs.length - 1]]
    : [...sharedQs, ...kept];
  return { ...base, questions: merged.map((q, i) => ({ ...q, order: i })) };
}

export interface StoredBatchTemplate {
  key: string;
  version: number;
  createdAt: string;
  interview: GeneratedInterview;
}

/** Template persisted in batch settings, only when its key matches the current settings. */
export function readStoredTemplate(settings: unknown, key: string): GeneratedInterview | null {
  const t = (settings as Record<string, unknown> | null | undefined)?.[GENERATION_TEMPLATE_SETTINGS_KEY] as
    | Partial<StoredBatchTemplate>
    | undefined;
  if (!t || t.key !== key || t.version !== BATCH_TEMPLATE_VERSION) return null;
  return parseSharedInterview(t.interview);
}

export function storedTemplate(key: string, interview: GeneratedInterview): StoredBatchTemplate {
  return { key, version: BATCH_TEMPLATE_VERSION, createdAt: new Date().toISOString(), interview };
}

/** Batch settings for API responses: drop private generation state. */
export function publicBatchSettings<T>(settings: T): T {
  if (!settings || typeof settings !== "object" || !(GENERATION_TEMPLATE_SETTINGS_KEY in settings)) return settings;
  const copy = { ...(settings as Record<string, unknown>) };
  delete copy[GENERATION_TEMPLATE_SETTINGS_KEY];
  return copy as T;
}

// ── In-process cache + de-dupe of concurrent shared generations ──

const TEMPLATE_TTL_MS = 6 * 60 * 60 * 1000;
const TEMPLATE_CACHE_MAX = 100;
const templateCache = new Map<string, { interview: GeneratedInterview; at: number }>();
const inflight = new Map<string, Promise<GeneratedInterview>>();

export function getCachedTemplate(cacheKey: string): GeneratedInterview | null {
  const hit = templateCache.get(cacheKey);
  if (!hit) return null;
  if (Date.now() - hit.at > TEMPLATE_TTL_MS) {
    templateCache.delete(cacheKey);
    return null;
  }
  return structuredClone(hit.interview);
}

export function setCachedTemplate(cacheKey: string, interview: GeneratedInterview): void {
  templateCache.delete(cacheKey);
  templateCache.set(cacheKey, { interview: structuredClone(interview), at: Date.now() });
  while (templateCache.size > TEMPLATE_CACHE_MAX) {
    const oldest = templateCache.keys().next().value;
    if (oldest === undefined) break;
    templateCache.delete(oldest);
  }
}

/**
 * One shared generation per key at a time: concurrent candidates of the same
 * batch await the same promise. Success is cached; failure is not (next call retries).
 */
export function sharedTemplateOnce(
  cacheKey: string,
  factory: () => Promise<GeneratedInterview>,
): Promise<GeneratedInterview> {
  const running = inflight.get(cacheKey);
  if (running) return running.then((t) => structuredClone(t));
  const p = factory().then((t) => {
    setCachedTemplate(cacheKey, t);
    return t;
  });
  inflight.set(cacheKey, p);
  p.then(
    () => inflight.delete(cacheKey),
    () => inflight.delete(cacheKey),
  );
  return p.then((t) => structuredClone(t));
}

/** Tests only. */
export function __resetBatchTemplateCache(): void {
  templateCache.clear();
  inflight.clear();
}
