import { z } from "zod";
import { ensureIntroQuestion, orderGeneralFirst } from "@/lib/question-order";
import { findDirectEarlyTopicAnswer } from "@/lib/voice/answered-ledger";

/**
 * Conditional skip rules for interview / bank questions.
 * Example: skip "Where do you live?" if intro already mentioned location.
 */
export type QuestionSkipIf = {
  /** Case-insensitive: skip when any prior USER answer contains any keyword. */
  answerContainsAny?: string[];
  /** Short label shown in UI / reports. */
  reason?: string;
};

/** Shared Zod schema for bank + interview question skipIf. */
export const questionSkipIfSchema = z
  .object({
    answerContainsAny: z.array(z.string().trim().min(1)).max(20).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .nullable()
  .optional();

export const skipIfSchemaShape = {
  answerContainsAny: true as const,
  reason: true as const,
};

export function parseSkipIf(raw: unknown): QuestionSkipIf | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const keywords = Array.isArray(o.answerContainsAny)
    ? o.answerContainsAny.map((k) => String(k).trim()).filter(Boolean)
    : [];
  if (!keywords.length && !o.reason) return null;
  return {
    answerContainsAny: keywords.length ? keywords : undefined,
    reason: typeof o.reason === "string" ? o.reason : undefined,
  };
}

export function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when this question should be skipped given prior user answers. */
export function shouldSkipQuestion(
  skipIf: unknown,
  priorUserAnswers: string[],
): boolean {
  const rule = parseSkipIf(skipIf);
  if (!rule?.answerContainsAny?.length) return false;
  const haystack = normalizeMatchText(priorUserAnswers.join("\n"));
  if (!haystack) return false;
  return rule.answerContainsAny.some((kw) => {
    const needle = normalizeMatchText(kw);
    return needle.length > 0 && haystack.includes(needle);
  });
}

/**
 * Find an earlier candidate answer snippet that directly covers `question`
 * (via explicit `skipIf` keyword match OR built-in screening/location topics
 * such as current city, current/expected CTC, notice period, explicit relocation).
 */
export function findEarlyAnswerForQuestion(
  question: { text?: string | null; skipIf?: unknown } | null | undefined,
  priorUserAnswers: ReadonlyArray<string | null | undefined>,
): { source: "topic" | "skipIf"; snippet: string } | null {
  const answers = priorUserAnswers.filter((x): x is string => typeof x === "string" && !!x.trim());
  if (!answers.length || !question) return null;

  const topicHit = findDirectEarlyTopicAnswer(question.text, answers);
  if (topicHit) return { source: "topic", snippet: topicHit.snippet };

  const rule = parseSkipIf(question.skipIf);
  if (rule?.answerContainsAny?.length) {
    for (let i = answers.length - 1; i >= 0; i--) {
      const sentences = answers[i].split(/(?<=[.!?।])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
      for (const s of sentences) {
        const ns = normalizeMatchText(s);
        if (rule.answerContainsAny.some((kw) => {
          const needle = normalizeMatchText(kw);
          return needle.length > 0 && ns.includes(needle);
        })) {
          return { source: "skipIf", snippet: s.length > 200 ? `${s.slice(0, 200)}…` : s };
        }
      }
      const na = normalizeMatchText(answers[i]);
      if (rule.answerContainsAny.some((kw) => {
        const needle = normalizeMatchText(kw);
        return needle.length > 0 && na.includes(needle);
      })) {
        return { source: "skipIf", snippet: answers[i].length > 200 ? `${answers[i].slice(0, 200)}…` : answers[i] };
      }
    }
  }
  return null;
}

/** Next index >= from that is not skipped / already directly answered (or length if none). */
export function nextAskableQuestionIndex(
  questions: { text?: string | null; skipIf?: unknown }[],
  fromIndex: number,
  priorUserAnswers: string[],
): number {
  let i = Math.max(0, fromIndex);
  while (
    i < questions.length &&
    (shouldSkipQuestion(questions[i]?.skipIf, priorUserAnswers) ||
      findDirectEarlyTopicAnswer(questions[i]?.text, priorUserAnswers) !== null)
  ) {
    i += 1;
  }
  return i;
}

const QUESTION_STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "your", "you", "are", "was", "were",
  "have", "has", "had", "will", "would", "could", "should", "can", "did", "does", "what",
  "when", "where", "which", "who", "whom", "whose", "why", "how", "into", "about", "please",
  "tell", "walk", "explain", "describe", "share", "give", "briefly", "also", "then",
  "more", "some", "any", "all", "our", "their", "they", "them", "its",
]);

function boundedEditDistance(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[b.length];
}

function fuzzyTokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 6) return false;
  return boundedEditDistance(a, b, 2) <= 2;
}

function fuzzyTokenIntersection(a: Set<string>, b: Set<string>): number {
  const remaining = new Set(b);
  let hits = 0;
  for (const t of a) {
    if (remaining.has(t)) {
      remaining.delete(t);
      hits += 1;
    }
  }
  for (const t of a) {
    if (b.has(t)) continue;
    for (const r of remaining) {
      if (fuzzyTokensMatch(t, r)) {
        remaining.delete(r);
        hits += 1;
        break;
      }
    }
  }
  return hits;
}

/** Soft overlap: generated/evaluated text is a rewording, typo-variant, or shortened form of a question. */
export function textsOverlap(a: string, b: string): boolean {
  const na = normalizeMatchText(a);
  const nb = normalizeMatchText(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 24 && longer.includes(shorter)) return true;
  const ta = new Set(na.split(" ").filter((w) => w.length > 2));
  const tb = new Set(nb.split(" ").filter((w) => w.length > 2));
  if (ta.size === 0 || tb.size === 0) return false;
  const inter = fuzzyTokenIntersection(ta, tb);
  const union = ta.size + tb.size - inter;
  if (union > 0 && inter / union >= 0.72) return true;

  // Shortened summary of a long multi-sentence question (e.g. trimmed intro/follow-up clauses).
  const ca = new Set([...ta].filter((w) => !QUESTION_STOP_WORDS.has(w)));
  const cb = new Set([...tb].filter((w) => !QUESTION_STOP_WORDS.has(w)));
  const minContent = Math.min(ca.size, cb.size);
  if (minContent >= 4) {
    const contentInter = fuzzyTokenIntersection(ca, cb);
    if (contentInter / minContent >= 0.8) return true;
  }
  return false;
}

export type PremadeExact = {
  text: string;
  type?: string;
  sectionName?: string;
  description?: string;
  options?: unknown;
  starterCode?: unknown;
  skipIf?: QuestionSkipIf | null;
};

/**
 * Ensure every premade appears with EXACT wording, listed FIRST (screening /
 * auto-include rounds before AI complementary Qs). Reworded near-duplicates
 * from the model are dropped; missing premade are inserted.
 */
export function enforceExactPremadeQuestions<
  T extends {
    text: string;
    type?: string;
    description?: string;
    options?: unknown;
    starterCode?: unknown;
    isRequired?: boolean;
    order?: number;
    skipIf?: unknown;
    validationRules?: unknown;
  },
>(questions: T[], premade: PremadeExact[]): T[] {
  if (!premade.length) return questions;

  const premadeExact: T[] = [];
  const usedGenerated = new Set<number>();

  for (const pm of premade) {
    if (!pm?.text?.trim()) continue;
    // Inline (avoid cycle with premade-sections): any bank/preset round skips overall score.
    const scoreRules = (pm.sectionName ?? "").trim()
      ? { excludeFromScore: true as const }
      : null;
    let hit = questions.findIndex(
      (q, i) => !usedGenerated.has(i) && textsOverlap(q.text, pm.text),
    );
    if (hit < 0) {
      hit = questions.findIndex(
        (q, i) =>
          !usedGenerated.has(i) &&
          normalizeMatchText(q.text) === normalizeMatchText(pm.text),
      );
    }
    if (hit >= 0) {
      usedGenerated.add(hit);
      premadeExact.push({
        ...questions[hit],
        text: pm.text,
        type: (pm.type as T["type"]) || questions[hit].type,
        description: pm.description || questions[hit].description,
        options: (pm.options as T["options"]) ?? questions[hit].options,
        starterCode: (pm.starterCode as T["starterCode"]) ?? questions[hit].starterCode,
        skipIf: pm.skipIf ?? questions[hit].skipIf,
        ...(scoreRules ? { validationRules: scoreRules } : {}),
      });
    } else {
      premadeExact.push({
        order: premadeExact.length,
        text: pm.text,
        type: (pm.type as T["type"]) || ("OPEN_ENDED" as T["type"]),
        description: pm.description || `From ${pm.sectionName || "Premade"} section`,
        isRequired: true,
        options: pm.options as T["options"],
        starterCode: pm.starterCode as T["starterCode"],
        skipIf: pm.skipIf ?? null,
        ...(scoreRules ? { validationRules: scoreRules } : {}),
      } as T);
    }
  }

  const complementary = questions.filter((_, i) => !usedGenerated.has(i));
  // General block in the canonical order (intro, CTC, location, bond, …), then AI Qs.
  return orderGeneralFirst(premadeExact, complementary).map((q, i) => ({ ...q, order: i }));
}

/**
 * Post-process a generated (or refined) question set: keep premade wording
 * first when provided, then guarantee exactly one unscored intro at the top.
 * Safe to call when premade is empty (still inserts or promotes an intro).
 */
export function finalizeGeneratedQuestions<
  T extends {
    text: string;
    type?: string;
    description?: string;
    options?: unknown;
    starterCode?: unknown;
    isRequired?: boolean;
    order?: number;
    skipIf?: unknown;
    validationRules?: unknown;
  },
>(questions: T[], premade: PremadeExact[] | null | undefined, language?: string | null): T[] {
  const exact = premade?.length ? enforceExactPremadeQuestions(questions, premade) : [...(questions ?? [])];
  return ensureIntroQuestion(exact, { language });
}

