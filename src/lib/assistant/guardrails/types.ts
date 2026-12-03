import type { TurnAdapterDeps } from "../llm-adapter";
import type { AssistantAttachment, AssistantAudience, AssistantCallerContext, AssistantPageContext, ProviderCandidate } from "../types";

export type GuardrailStage = "input" | "dialog" | "retrieval" | "execution" | "output";
export type GuardrailAction = "allow" | "sanitize" | "block" | "warn";

export type GuardrailCategory =
  | "prompt_injection"
  | "jailbreak"
  | "pii_secret"
  | "toxicity"
  | "hiring_bias"
  | "off_topic"
  | "memory_poisoning"
  | "hallucination"
  | "unsafe_url"
  | "tenant_boundary";

export interface GuardrailDecision {
  stage: GuardrailStage;
  action: GuardrailAction;
  category?: GuardrailCategory;
  reason?: string;
  sanitizedText?: string;
  blockedMessage?: string;
  usedJudge?: boolean;
  tokensUsed?: number;
  providerUsed?: string;
  modelUsed?: string;
  keyTier?: "free" | "paid";
}

export interface GuardrailConfig {
  enabled: boolean;
  llmJudgeEnabled: boolean;
}

export function getGuardrailConfig(): GuardrailConfig {
  return {
    enabled: process.env.ASSISTANT_GUARDRAILS_ENABLED !== "false",
    llmJudgeEnabled: process.env.ASSISTANT_GUARDRAILS_LLM_JUDGE !== "false",
  };
}

export interface InputRailContext {
  userMessage: string;
  attachments?: AssistantAttachment[];
  caller: AssistantCallerContext;
  hasPriorAssistantTurn: boolean;
  isSmallTalk: boolean;
  candidates: ProviderCandidate[];
  llmDeps?: TurnAdapterDeps;
  signal?: AbortSignal;
}

export interface OutputRailContext {
  text: string;
  userMessage: string;
  caller: AssistantCallerContext;
  page: AssistantPageContext;
  groundedUrls: string[];
  groundedUuids: string[];
  candidates: ProviderCandidate[];
  llmDeps?: TurnAdapterDeps;
  signal?: AbortSignal;
}

export interface JudgeVerdict {
  safe: boolean;
  category?: GuardrailCategory;
  reason: string;
  tokensUsed: number;
  providerUsed?: string;
  modelUsed?: string;
  keyTier?: "free" | "paid";
}

export type RuleMatch = {
  matched: boolean;
  severity: "none" | "borderline" | "block";
  category?: GuardrailCategory;
  reason?: string;
};

export type AudienceScope = AssistantAudience;
