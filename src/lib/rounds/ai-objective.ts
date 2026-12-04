import type { QuestionPlanItem } from "@/lib/round-two/types";

/** One question the AI interviewer is given in a dynamic round (it then decides the rest from the objective). */
export const DYNAMIC_SEED_QUESTION = "To start, tell me about the most relevant work you have done recently for this role.";

/** The interview objective the AI interviewer follows for an AI next round. */
export function composeAiObjective(i: {
  baseObjective: string | null;
  roundObjective: string | null;
  aiMode: "fixed" | "dynamic";
  earlierRounds: string;
}): string {
  const parts: string[] = [];
  if (i.baseObjective?.trim()) parts.push(i.baseObjective.trim());
  if (i.roundObjective?.trim()) parts.push(`This round's objective: ${i.roundObjective.trim()}`);
  parts.push(
    i.aiMode === "dynamic"
      ? "Decide the topics and follow-up questions yourself from the objective and the earlier rounds below. Probe weak areas and cross-check earlier claims. Ask roughly 8 to 10 questions."
      : "Ask the listed questions. Use the earlier rounds below only to choose sharper follow-ups.",
  );
  if (i.earlierRounds.trim()) parts.push(`Earlier rounds (do not repeat what is already well covered):\n${i.earlierRounds.trim()}`);
  return parts.join("\n\n");
}

/** `questions` table rows for the hidden interview. Fixed: one OPEN_ENDED row per plan item; dynamic: a single seed question. */
export function planToQuestionRows(
  aiMode: "fixed" | "dynamic",
  plan: QuestionPlanItem[],
): { order: number; text: string; description: string | null; type: "OPEN_ENDED"; followUpPrompts: string[] | null; isRequired: true }[] {
  if (aiMode === "dynamic") {
    return [{ order: 0, text: DYNAMIC_SEED_QUESTION, description: null, type: "OPEN_ENDED", followUpPrompts: null, isRequired: true }];
  }
  return plan.map((q, order) => ({
    order,
    text: q.text,
    description: q.rationale ?? null,
    type: "OPEN_ENDED" as const,
    followUpPrompts: q.followUps?.length ? q.followUps : null,
    isRequired: true as const,
  }));
}
