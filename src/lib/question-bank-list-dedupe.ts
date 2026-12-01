/** Collapse interview-scoped question rows for the Question Bank "All Questions" list. */

export function normalizeQuestionBankText(text: string): string {
  return text.trim().toLowerCase();
}

export type BankListQuestionInput = {
  id: string;
  text: string;
  type: string;
  createdAt: string | Date;
  interview?: { id: string; title: string } | null;
};

export type BankListQuestion<T extends BankListQuestionInput = BankListQuestionInput> = T & {
  /** All question ids sharing this text+type (for bulk select/delete). */
  ids: string[];
  interviewTitles: string[];
  occurrenceCount: number;
};

function createdAtMs(value: string | Date): number {
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * One row per normalized text + type. Representative = newest createdAt.
 * Interview rows stay separate in DB; this is list presentation only.
 */
export function dedupeQuestionsForBankList<T extends BankListQuestionInput>(
  questions: T[],
): BankListQuestion<T>[] {
  type Acc = {
    order: number;
    representative: T;
    ids: string[];
    interviewTitles: string[];
  };
  const groups = new Map<string, Acc>();

  for (const q of questions) {
    const key = `${normalizeQuestionBankText(q.text)}\0${q.type}`;
    const title = q.interview?.title?.trim();
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        order: groups.size,
        representative: q,
        ids: [q.id],
        interviewTitles: title ? [title] : [],
      });
      continue;
    }
    existing.ids.push(q.id);
    if (title && !existing.interviewTitles.includes(title)) {
      existing.interviewTitles.push(title);
    }
    if (createdAtMs(q.createdAt) >= createdAtMs(existing.representative.createdAt)) {
      existing.representative = q;
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => a.order - b.order)
    .map((g) => ({
      ...g.representative,
      ids: g.ids,
      interviewTitles: g.interviewTitles,
      occurrenceCount: g.ids.length,
    }));
}
