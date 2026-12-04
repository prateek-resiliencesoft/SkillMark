/** Summary of an earlier round (>= 2), fed to later rounds' AI (plan, copilot, report, AI interviewer). */
export interface PriorRoundContext {
  roundNumber: number;
  kind: "ai" | "manual";
  score: number | null;
  summary: string;
  strengths: string[];
  concerns: string[];
}

export function priorRoundsPrompt(rounds: PriorRoundContext[] | undefined): string {
  if (!rounds?.length) return "";
  const lines: string[] = [];
  for (const r of [...rounds].sort((a, b) => a.roundNumber - b.roundNumber)) {
    lines.push(`Round ${r.roundNumber} (${r.kind === "ai" ? "AI" : "manual panel"})${r.score != null ? ` score: ${r.score.toFixed(1)} / 10` : ""}`);
    if (r.summary) lines.push(`  Summary: ${r.summary}`);
    if (r.strengths.length) lines.push(`  Strengths: ${r.strengths.join("; ")}`);
    if (r.concerns.length) lines.push(`  Concerns: ${r.concerns.join("; ")}`);
  }
  return lines.join("\n");
}
