import type { AiProviderId, AssistantMessage, AssistantThread, ContextBudgetStatus } from "./types";

export interface ModelContextBudget {
  maxTokens: number;
  compactThresholdTokens: number;
  maxActiveMessages: number;
}

const DEFAULT_KEEP_RECENT = 6;

export function getModelContextBudget(
  provider?: AiProviderId | string | null,
  model?: string | null,
): ModelContextBudget {
  const p = (provider ?? "").toLowerCase();
  const m = (model ?? "").toLowerCase();

  if (p === "groq") {
    // Groq free/developer tiers often cap requests/TPM tightly; keep headroom clean.
    const is8b = m.includes("8b") || m.includes("gemma");
    return {
      maxTokens: is8b ? 20_000 : 32_000,
      compactThresholdTokens: is8b ? 11_000 : 18_000,
      maxActiveMessages: 16,
    };
  }
  if (p === "gemini") {
    return { maxTokens: 96_000, compactThresholdTokens: 56_000, maxActiveMessages: 18 };
  }
  if (p === "anthropic") {
    return { maxTokens: 96_000, compactThresholdTokens: 56_000, maxActiveMessages: 18 };
  }
  if (p === "openai") {
    return { maxTokens: 64_000, compactThresholdTokens: 40_000, maxActiveMessages: 16 };
  }
  // nvidia / custom / unknown
  return { maxTokens: 32_000, compactThresholdTokens: 20_000, maxActiveMessages: 16 };
}

export function estimateMessageTokens(m: Pick<AssistantMessage, "content" | "tokens" | "attachments" | "toolCalls">): number {
  if (typeof m.tokens === "number" && m.tokens > 0 && !m.attachments?.length) {
    return m.tokens;
  }
  let chars = m.content.length;
  for (const a of m.attachments ?? []) {
    chars += Math.min(8_000, a.extractedText?.length ?? 200);
  }
  for (const tc of m.toolCalls ?? []) {
    chars += JSON.stringify(tc).length;
  }
  return Math.max(8, Math.ceil(chars / 4));
}

export function computeContextBudgetStatus(
  thread: Pick<AssistantThread, "selectedProvider" | "selectedModel" | "rollingSummary" | "compactedCount">,
  activeMessages: AssistantMessage[],
  systemPromptTokens = 0,
): ContextBudgetStatus {
  const budget = getModelContextBudget(thread.selectedProvider, thread.selectedModel);
  const msgTokens = activeMessages.reduce((sum, m) => sum + estimateMessageTokens(m), 0);
  const summaryTokens = thread.rollingSummary ? Math.ceil(thread.rollingSummary.length / 4) : 0;
  const activeTokens = Math.max(0, msgTokens + summaryTokens + systemPromptTokens);
  const percentUsed = Math.min(100, Math.round((activeTokens / Math.max(1, budget.maxTokens)) * 100));

  return {
    activeTokens,
    maxTokens: budget.maxTokens,
    compactThresholdTokens: budget.compactThresholdTokens,
    activeMessages: activeMessages.length,
    compactedMessages: thread.compactedCount,
    hasSummary: Boolean(thread.rollingSummary),
    percentUsed,
  };
}

export function needsCompaction(
  activeMessages: AssistantMessage[],
  status: ContextBudgetStatus,
  force = false,
): boolean {
  if (activeMessages.length <= 1) return false;
  if (status.activeTokens >= status.compactThresholdTokens) return true;
  if (activeMessages.length <= 2) return false;
  return force || activeMessages.length > 16;
}

export function splitForCompaction(
  activeMessages: AssistantMessage[],
  keepRecent = DEFAULT_KEEP_RECENT,
): { toCompact: AssistantMessage[]; toKeep: AssistantMessage[] } {
  if (activeMessages.length <= 1) return { toCompact: [], toKeep: activeMessages };
  const safeKeep = activeMessages.length <= 2 ? 1 : Math.min(activeMessages.length - 1, Math.max(2, keepRecent));
  let cut = Math.max(1, activeMessages.length - safeKeep);
  // Prefer starting the kept tail on a user message when more than 2 messages exist.
  while (cut > 1 && activeMessages[cut]?.role === "assistant") {
    cut -= 1;
  }
  return {
    toCompact: activeMessages.slice(0, cut),
    toKeep: activeMessages.slice(cut),
  };
}

export function buildCompactionPrompt(
  previousSummary: string | null | undefined,
  olderMessages: AssistantMessage[],
): string {
  const transcript = olderMessages
    .map((m) => {
      const files = m.attachments?.length ? ` [Attachments: ${m.attachments.map((a) => a.name).join(", ")}]` : "";
      const tools = m.toolCalls?.length
        ? ` [Tools: ${m.toolCalls.map((t) => `${t.name}(${t.status})`).join(", ")}]`
        : "";
      return `${m.role.toUpperCase()}${files}${tools}: ${m.content.slice(0, 1_500)}`;
    })
    .join("\n\n");

  return [
    "Summarize the earlier assistant conversation below into a concise factual state memo (under 2,000 characters).",
    "Rules:",
    "- Preserve exact entity IDs (interviewId, batchId, projectId, sessionId, roundTwoId, orgId), URLs, email addresses, candidate names, and errors diagnosed.",
    "- Preserve what actions were already executed vs cancelled or still requested.",
    "- Do NOT invent details not in the conversation.",
    previousSummary ? `\nPrevious rolling summary:\n${previousSummary}\n` : "",
    `\nMessages to fold into summary:\n${transcript}`,
  ]
    .filter(Boolean)
    .join("\n");
}
