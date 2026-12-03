import type { ReasoningStep } from "@/lib/ai/graph/types";
import type { ProviderCapId } from "@/lib/ai/capabilities";

export type AiProviderId = ProviderCapId;
export type AiKeyTier = "free" | "paid";

export type AssistantAudience = "org" | "admin";

export interface AssistantAttachment {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  kind: "cv" | "jd" | "doc" | "image";
  /** Extracted markdown/text preview (untrusted data, bounded). */
  extractedText?: string;
  /** Structured candidate info when `kind === "cv"`. */
  parsedProfile?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    skills?: string[];
    workExperience?: string | null;
    education?: string | null;
    notes?: string | null;
  };
  /** Object storage key if staged for CV creation / batch attachment. */
  storageKey?: string;
}

export interface AssistantPageContext {
  pathname: string;
  audience: AssistantAudience;
  orgId?: string;
  orgName?: string;
  orgPlan?: string;
  orgRole?: string;
  projectId?: string;
  projectName?: string;
  interviewId?: string;
  batchId?: string;
  sessionId?: string;
  roundTwoId?: string;
  formId?: string;
  adminOrgId?: string;
  recentErrors?: string[];
}

export interface ProviderCandidate {
  provider: AiProviderId;
  apiKey: string;
  baseUrl?: string;
  model: string;
  keyTier: AiKeyTier;
  keyIndex: number;
  label?: string;
}

export interface AvailableModelOption {
  provider: AiProviderId;
  model: string;
  label: string;
  keyTier: AiKeyTier;
  configuredKeys: number;
}

export interface DocCitation {
  id: string;
  title: string;
  url: string;
  snippet: string;
  source: "docs" | "api" | "runbook" | "org_knowledge" | "help_video";
}

export interface AssistantToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  mode: "read" | "write" | "meta";
  status: "done" | "error" | "awaiting_confirmation";
  resultSummary?: string;
}

export interface PendingActionCard {
  actionId: string;
  threadId: string;
  toolName: string;
  title: string;
  summary: string;
  severity: "write" | "destructive";
  args: Record<string, unknown>;
  previewItems: string[];
  status: "pending" | "approved" | "cancelled" | "executed" | "failed" | "expired";
  expiresAt: string;
  result?: Record<string, unknown>;
  error?: string;
}

export interface ContextBudgetStatus {
  activeTokens: number;
  maxTokens: number;
  compactThresholdTokens: number;
  activeMessages: number;
  compactedMessages: number;
  hasSummary: boolean;
  percentUsed: number;
}

export interface AssistantMessage {
  id: string;
  threadId: string;
  role: "user" | "assistant";
  content: string;
  attachments?: AssistantAttachment[];
  citations?: DocCitation[];
  steps?: ReasoningStep[];
  toolCalls?: AssistantToolCallRecord[];
  pendingAction?: PendingActionCard | null;
  traceId?: string | null;
  traceUrl?: string | null;
  modelUsed?: string | null;
  tokens?: number;
  isCompacted?: boolean;
  feedbackRating?: 1 | -1 | null;
  feedbackReason?: string | null;
  createdAt: string;
}

export interface AssistantThread {
  id: string;
  userId: string;
  orgId: string | null;
  audience: AssistantAudience;
  title: string;
  selectedProvider: AiProviderId | null;
  selectedModel: string | null;
  rollingSummary: string | null;
  activeTokens: number;
  compactedCount: number;
  createdAt: string;
  updatedAt: string;
}

export type MemoryScope = "org" | "user";

export interface AssistantMemoryItem {
  id: string;
  orgId: string | null;
  userId: string;
  scope: MemoryScope;
  category: string;
  fact: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantAuditEntry {
  id: string;
  threadId: string;
  userId: string;
  orgId: string | null;
  audience: AssistantAudience;
  toolName: string;
  mode: "read" | "write" | "meta";
  status: "ok" | "denied" | "error" | "cancelled";
  latencyMs: number;
  resultSummary: string | null;
  traceId: string | null;
  createdAt: string;
}

export interface AssistantCallerContext {
  userId: string;
  userName?: string | null;
  userEmail?: string | null;
  platformRole: string;
  audience: AssistantAudience;
  orgId: string | null;
  orgRole: string | null;
  orgPlan: string | null;
  permissions: string[];
  projectIds: string[];
}

export type AssistantSseEvent =
  | { type: "thread"; thread: AssistantThread }
  | { type: "step"; step: ReasoningStep }
  | { type: "thinking"; delta: string }
  | { type: "token"; delta: string }
  | { type: "citation"; citation: DocCitation }
  | { type: "confirmation_required"; action: PendingActionCard }
  | { type: "action_result"; action: PendingActionCard }
  | { type: "context_status"; budget: ContextBudgetStatus }
  | { type: "done"; message: AssistantMessage; thread: AssistantThread; budget: ContextBudgetStatus }
  | { type: "error"; error: string; code?: string };
