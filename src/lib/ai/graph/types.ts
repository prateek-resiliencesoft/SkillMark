/** Client-safe shapes for the AI reasoning timeline. */

export type StepStatus = "running" | "done" | "error" | "skipped";

export interface ReasoningStep {
  /** Unique per run (node name + occurrence, e.g. "draft#2" on a retry loop). */
  id: string;
  node: string;
  label: string;
  status: StepStatus;
  /** Plain-language outcome of the step ("Found 9 claims in the CV"). */
  detail?: string;
  /** Model-emitted reasoning (`<think>` text or a model-written rationale). */
  thinking?: string;
  startedAt: number;
  ms?: number;
  tokens?: number;
  /** Prompt / input tokens when the provider reported usage. */
  promptTokens?: number;
  /** Completion / output tokens when the provider reported usage. */
  completionTokens?: number;
  /** Input tokens from paid keys (₹ billable). */
  paidPromptTokens?: number;
  /** Output tokens from paid keys (₹ billable). */
  paidCompletionTokens?: number;
  /** Input tokens from free-tier keys (shown, ₹0). */
  freePromptTokens?: number;
  /** Output tokens from free-tier keys (shown, ₹0). */
  freeCompletionTokens?: number;
  models?: string[];
  /** Explicit provider IDs paired with `models` so Usage never misattributes ambiguous model names. */
  providers?: string[];
}

export const AI_FLOWS = [
  "question-generation",
  "question-refine",
  "round2-plan",
  "round2-context",
  "round2-copilot",
  "round2-report",
  "round2-scoring",
  "round2-stt",
  "round1-summary",
  "round1-voice",
  "round1-chat",
  "resume-parse",
  "screening",
  "candidate-tailoring",
  "candidate-communication",
  "transcript-stt",
  "assistant",
  "ai-inference",
] as const;

export type AiFlow = (typeof AI_FLOWS)[number];

export interface AiRunView {
  id: string;
  flow: AiFlow;
  status: "running" | "done" | "error";
  steps: ReasoningStep[];
  tokens: number;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
  /** Langfuse deep link; only returned to org admins. */
  traceUrl: string | null;
}

export const FLOW_LABELS: Record<AiFlow, string> = {
  "question-generation": "Question set generation",
  "question-refine": "Question set refinement",
  "round2-plan": "Round 2 question plan",
  "round2-context": "Reading earlier rounds",
  "round2-copilot": "Live copilot",
  "round2-report": "Round 2 report",
  "round2-scoring": "Round 2 live scoring",
  "round2-stt": "Round 2 speech-to-text",
  "round1-summary": "Round 1 report",
  "round1-voice": "Round 1 voice interview",
  "round1-chat": "Round 1 chat interview",
  "resume-parse": "Resume & CV parsing",
  screening: "Candidate screening",
  "candidate-tailoring": "Candidate question tailoring",
  "candidate-communication": "Feedback & rejection drafts",
  "transcript-stt": "Recording transcription",
  assistant: "AI assistant",
  "ai-inference": "AI analysis",
};
