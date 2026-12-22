export type LLMContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string | LLMContentPart[];
}

export interface GenerationParams {
  messages: LLMMessage[];
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  /** Ask for a JSON object response (OpenAI-compatible response_format). Ignored by providers without support. */
  jsonMode?: boolean;
  /** Abort the call (time budget / client gone). Honoured by the OpenAI-compatible providers. */
  signal?: AbortSignal;
  /** SDK-level retries on 429/5xx (default 2). Set 0 when the caller fails over itself. */
  maxRetries?: number;
  /**
   * Time limit for ONE provider/key in the failover chain, so a slow one can't use up the
   * whole `signal` deadline before a backup is tried. Not applied to the last entry.
   */
  attemptTimeoutMs?: number;
  /**
   * Ask thinking models to reason less (faster). Only Gemini 2.5+/3+ on the
   * OpenAI-compatible provider honours it; other providers/models ignore it.
   */
  reasoningEffort?: "low";
}

export interface LLMResponse {
  content: string;
  finishReason: string;
  /** Actual model ID served (set when fallback selects another model in the chain). */
  model?: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface LLMProvider {
  id: string;
  name: string;
  models: string[];
  defaultModel: string;
  generateResponse(params: GenerationParams & { model?: string }): Promise<LLMResponse>;
  streamResponse(
    params: GenerationParams & { model?: string }
  ): AsyncIterable<string>;
}

export interface AssessmentCriterion {
  name: string;
  description: string;
}

export interface GeneratedInterview {
  title: string;
  description: string;
  objective: string;
  /** Short hiring role, e.g. "Flutter Developer", "HR Business Partner", "MERN Stack Developer". */
  jobRole?: string;
  assessmentCriteria: AssessmentCriterion[];
  estimatedDurationMinutes: number;
  questions: GeneratedQuestion[];
  recommendedSettings: {
    mode?: "CHAT" | "VOICE" | "HYBRID";
    chatEnabled?: boolean;
    voiceEnabled?: boolean;
    videoEnabled?: boolean;
    followUpDepth: "LIGHT" | "MODERATE" | "DEEP";
    aiTone: "CASUAL" | "PROFESSIONAL" | "FORMAL" | "FRIENDLY";
    aiGender?: "FEMALE" | "MALE";
    aiName: string;
  };
}

export interface GeneratedQuestion {
  order: number;
  text: string;
  type: "OPEN_ENDED" | "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "CODING" | "WHITEBOARD" | "RESEARCH";
  description?: string;
  timeLimitSeconds?: number;
  isRequired: boolean;
  options?: { options: string[]; allowMultiple?: boolean };
  followUpPrompts?: string[];
  /** Starter code template for CODING questions. */
  starterCode?: { language: string; code: string };
  /** Skip when prior user answers already cover these keywords. */
  skipIf?: { answerContainsAny?: string[]; reason?: string } | null;
  /** Screening/HR premade: overall score ignores these. */
  validationRules?: { excludeFromScore?: boolean } | null;
}
