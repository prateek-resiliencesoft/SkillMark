import type { AiKeyTier, AiTaskKind } from "@/lib/ai/credentials";
import type { AiFlow, ReasoningStep } from "@/lib/ai/graph/types";
import { createLogger } from "@/lib/logger";
import { supabaseAdmin } from "@/lib/supabase/admin";

const log = createLogger("ai/usage-recorder");

export function taskToAiFlow(task?: AiTaskKind | string | null, explicitFlow?: string | null): AiFlow | string {
  if (explicitFlow?.trim()) return explicitFlow.trim();
  switch (task) {
    case "generate":
      return "question-generation";
    case "report":
      return "round1-summary";
    case "resume":
      return "resume-parse";
    case "screening":
      return "screening";
    case "voice":
      return "round1-voice";
    case "interview":
      return "round1-chat";
    case "round2_live":
      return "round2-copilot";
    case "round2_scoring":
      return "round2-scoring";
    case "round2_report":
      return "round2-report";
    case "round2_transcript":
      return "round2-stt";
    default:
      return "ai-inference";
  }
}

export interface BuildUsageStepInput {
  id?: string;
  node: string;
  label: string;
  status?: ReasoningStep["status"];
  provider?: string | null;
  model?: string | null;
  keyTier?: AiKeyTier;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  detail?: string;
  startedAt?: number;
  ms?: number;
}

export function buildUsageStep(input: BuildUsageStepInput): ReasoningStep {
  const tier: AiKeyTier = input.keyTier === "free" ? "free" : "paid";
  let inTok = Math.max(0, Math.round(input.promptTokens ?? 0));
  let outTok = Math.max(0, Math.round(input.completionTokens ?? 0));
  const total = Math.max(inTok + outTok, Math.round(input.totalTokens ?? 0));
  if (inTok === 0 && outTok === 0 && total > 0) {
    inTok = Math.round(total * 0.7);
    outTok = Math.max(0, total - inTok);
  }
  const provider = input.provider?.trim() || undefined;
  const model = input.model?.trim() || undefined;

  return {
    id: input.id ?? input.node,
    node: input.node,
    label: input.label,
    status: input.status ?? "done",
    ...(input.detail ? { detail: input.detail.slice(0, 600) } : {}),
    startedAt: input.startedAt ?? Date.now(),
    ...(input.ms != null ? { ms: Math.max(0, Math.round(input.ms)) } : {}),
    ...(total > 0 ? { tokens: total } : {}),
    ...(inTok > 0 || outTok > 0 ? { promptTokens: inTok, completionTokens: outTok } : {}),
    ...(tier === "free"
      ? {
          ...(inTok > 0 ? { freePromptTokens: inTok } : {}),
          ...(outTok > 0 ? { freeCompletionTokens: outTok } : {}),
        }
      : {
          ...(inTok > 0 ? { paidPromptTokens: inTok } : {}),
          ...(outTok > 0 ? { paidCompletionTokens: outTok } : {}),
        }),
    ...(model ? { models: [model] } : {}),
    ...(provider ? { providers: [provider] } : {}),
  };
}

export interface RecordAiRunInput {
  organizationId?: string | null;
  flow: AiFlow | string;
  userId?: string | null;
  subject?: { type: string; id: string } | null;
  status?: "running" | "done" | "error";
  steps: ReasoningStep[];
  tokens?: number;
  error?: string | null;
  startedAt?: string;
  endedAt?: string | null;
}

export async function recordAiRun(input: RecordAiRunInput): Promise<string | null> {
  if (!input.organizationId) return null;
  const totalTokens =
    input.tokens != null
      ? Math.max(0, Math.round(input.tokens))
      : input.steps.reduce((sum, s) => sum + Math.max(0, Math.round(s.tokens ?? 0)), 0);
  const now = new Date().toISOString();
  const status = input.status ?? "done";
  try {
    const { data, error } = await supabaseAdmin
      .from("ai_runs")
      .insert({
        organizationId: input.organizationId,
        flow: input.flow,
        subjectType: input.subject?.type ?? null,
        subjectId: input.subject?.id ?? null,
        status,
        steps: input.steps,
        tokens: totalTokens,
        error: input.error ? input.error.slice(0, 500) : null,
        createdBy: input.userId ?? null,
        startedAt: input.startedAt ?? now,
        endedAt: status === "running" ? null : (input.endedAt ?? now),
      })
      .select("id")
      .single();
    if (error) throw error;
    const id = (data?.id as string | undefined) ?? null;
    if (status === "error" && input.subject?.type !== "session") {
      void import("@/lib/session-error-log-server")
        .then((m) => m.recordAiFailureSignal({ id, flow: input.flow, err: input.error ?? "AI request failed", organizationId: input.organizationId }))
        .catch(() => {});
    }
    return id;
  } catch (err) {
    log.warn("ai_runs insert failed", err instanceof Error ? err.message : err);
    return null;
  }
}

export async function updateAiRun(
  runId: string,
  patch: {
    status?: "running" | "done" | "error";
    steps?: ReasoningStep[];
    tokens?: number;
    error?: string | null;
    endedAt?: string | null;
  },
): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from("ai_runs").update(patch).eq("id", runId);
    if (error) log.warn("ai_runs update failed", error.message);
  } catch (err) {
    log.warn("ai_runs update error", err instanceof Error ? err.message : err);
  }
}

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  responseTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

type VoiceBucket = {
  provider: string;
  model: string;
  keyTier: AiKeyTier;
  inputTokens: number;
  outputTokens: number;
};

/**
 * Accumulates real-time voice interview tokens (and falls back to audio/text estimation
 * if the realtime provider did not emit usage metadata before disconnect).
 */
export class SessionVoiceUsageTracker {
  private readonly organizationId: string | null | undefined;
  private readonly sessionId: string;
  private readonly flow: string;
  private readonly startedAt = new Date().toISOString();
  private readonly startedMs = Date.now();
  private current: { provider: string; model: string; keyTier: AiKeyTier };
  private buckets = new Map<string, VoiceBucket>();
  private pendingTurn: { prompt: number; resp: number } | null = null;
  private lastCommitted: { prompt: number; resp: number } | null = null;
  private fallback = {
    audioInSec: 0,
    audioOutSec: 0,
    textInChars: 0,
    textOutChars: 0,
  };
  private runId: string | null = null;
  private lastSavedTokens = -1;
  private lastSavedStatus: "running" | "done" | "error" | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(opts: {
    organizationId: string | null | undefined;
    sessionId: string;
    flow?: string;
    provider: string;
    model: string;
    keyTier?: AiKeyTier;
  }) {
    this.organizationId = opts.organizationId;
    this.sessionId = opts.sessionId;
    this.flow = opts.flow ?? "round1-voice";
    this.current = {
      provider: opts.provider,
      model: opts.model,
      keyTier: opts.keyTier ?? "paid",
    };
  }

  setActiveCandidate(next: { provider?: string; model?: string; keyTier?: AiKeyTier }) {
    this.current = {
      provider: next.provider ?? this.current.provider,
      model: next.model ?? this.current.model,
      keyTier: next.keyTier ?? this.current.keyTier,
    };
  }

  private bucket(): VoiceBucket {
    const key = `${this.current.provider}::${this.current.model}::${this.current.keyTier}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { ...this.current, inputTokens: 0, outputTokens: 0 };
      this.buckets.set(key, b);
    }
    return b;
  }

  /** Call when a new model turn or user turn begins so post-turn updates belong only to the current turn. */
  onTurnStart() {
    this.lastCommitted = null;
  }

  onTurnEnd() {
    if (!this.pendingTurn) {
      this.lastCommitted = { prompt: 0, resp: 0 };
      return;
    }
    const b = this.bucket();
    b.inputTokens += this.pendingTurn.prompt;
    b.outputTokens += this.pendingTurn.resp;
    this.lastCommitted = { ...this.pendingTurn };
    this.pendingTurn = null;
  }

  noteGeminiUsageMetadata(um: GeminiUsageMetadata | null | undefined, isGenerating: boolean) {
    if (!um) return;
    let prompt = Math.max(0, Math.round(um.promptTokenCount ?? 0));
    let resp = Math.max(
      0,
      Math.round((um.responseTokenCount ?? um.candidatesTokenCount ?? 0) + (um.thoughtsTokenCount ?? 0)),
    );
    const total = Math.max(0, Math.round(um.totalTokenCount ?? 0));
    if (prompt === 0 && resp === 0 && total > 0) {
      prompt = Math.round(total * 0.7);
      resp = Math.max(0, total - prompt);
    }
    if (prompt === 0 && resp === 0) return;

    if (isGenerating) {
      this.pendingTurn = {
        prompt: Math.max(this.pendingTurn?.prompt ?? 0, prompt),
        resp: Math.max(this.pendingTurn?.resp ?? 0, resp),
      };
      return;
    }

    if (this.pendingTurn) {
      const mergedPrompt = Math.max(this.pendingTurn.prompt, prompt);
      const mergedResp = Math.max(this.pendingTurn.resp, resp);
      const b = this.bucket();
      b.inputTokens += mergedPrompt;
      b.outputTokens += mergedResp;
      this.lastCommitted = { prompt: mergedPrompt, resp: mergedResp };
      this.pendingTurn = null;
      return;
    }

    if (this.lastCommitted) {
      const dPrompt = Math.max(0, prompt - this.lastCommitted.prompt);
      const dResp = Math.max(0, resp - this.lastCommitted.resp);
      if (dPrompt > 0 || dResp > 0) {
        const b = this.bucket();
        b.inputTokens += dPrompt;
        b.outputTokens += dResp;
        this.lastCommitted = {
          prompt: Math.max(this.lastCommitted.prompt, prompt),
          resp: Math.max(this.lastCommitted.resp, resp),
        };
      }
      return;
    }

    const b = this.bucket();
    b.inputTokens += prompt;
    b.outputTokens += resp;
    this.lastCommitted = { prompt, resp };
  }

  noteOpenAiUsage(usage: { input_tokens?: number; output_tokens?: number; total_tokens?: number } | null | undefined) {
    if (!usage) return;
    let inTok = Math.max(0, Math.round(usage.input_tokens ?? 0));
    let outTok = Math.max(0, Math.round(usage.output_tokens ?? 0));
    const total = Math.max(0, Math.round(usage.total_tokens ?? 0));
    if (inTok === 0 && outTok === 0 && total > 0) {
      inTok = Math.round(total * 0.7);
      outTok = Math.max(0, total - inTok);
    }
    if (inTok === 0 && outTok === 0) return;
    const b = this.bucket();
    b.inputTokens += inTok;
    b.outputTokens += outTok;
  }

  noteInputAudioBytes(bytes: number, sampleRate = 16_000) {
    if (bytes > 0) this.fallback.audioInSec += bytes / (2 * sampleRate);
  }

  noteOutputAudioBytes(bytes: number, sampleRate = 24_000) {
    if (bytes > 0) this.fallback.audioOutSec += bytes / (2 * sampleRate);
  }

  noteInputChars(chars: number) {
    if (chars > 0) this.fallback.textInChars += chars;
  }

  noteOutputChars(chars: number) {
    if (chars > 0) this.fallback.textOutChars += chars;
  }

  snapshot(): { steps: ReasoningStep[]; totalTokens: number } {
    const bucketList = [...this.buckets.values()].map((b) => ({ ...b }));
    if (this.pendingTurn) {
      const target = bucketList[bucketList.length - 1] ?? { ...this.current, inputTokens: 0, outputTokens: 0 };
      target.inputTokens += this.pendingTurn.prompt;
      target.outputTokens += this.pendingTurn.resp;
      if (bucketList.length === 0) bucketList.push(target);
    }

    const realTotal = bucketList.reduce((n, b) => n + b.inputTokens + b.outputTokens, 0);
    if (realTotal === 0) {
      // ~25 audio tokens/sec + ~4 chars/token fallback when provider emitted no usageMetadata
      const estIn = Math.round(this.fallback.audioInSec * 25 + this.fallback.textInChars / 4);
      const estOut = Math.round(this.fallback.audioOutSec * 25 + this.fallback.textOutChars / 4);
      if (estIn > 0 || estOut > 0) {
        bucketList.length = 0;
        bucketList.push({ ...this.current, inputTokens: estIn, outputTokens: estOut });
      }
    }

    const elapsedMs = Date.now() - this.startedMs;
    const steps: ReasoningStep[] = bucketList
      .filter((b) => b.inputTokens + b.outputTokens > 0)
      .map((b, idx) =>
        buildUsageStep({
          id: idx === 0 ? "voice_session" : `voice_session#${idx + 1}`,
          node: "voice_session",
          label: `Live voice interview (${b.provider})`,
          provider: b.provider,
          model: b.model,
          keyTier: b.keyTier,
          promptTokens: b.inputTokens,
          completionTokens: b.outputTokens,
          totalTokens: b.inputTokens + b.outputTokens,
          detail: realTotal > 0 ? "Provider token usage" : "Estimated from live audio & text",
          startedAt: this.startedMs,
          ms: elapsedMs,
        }),
      );
    const totalTokens = steps.reduce((n, s) => n + (s.tokens ?? 0), 0);
    return { steps, totalTokens };
  }

  flush(status: "running" | "done" | "error" = "done", error?: string | null): Promise<void> {
    if (!this.organizationId) return Promise.resolve();
    const { steps, totalTokens } = this.snapshot();
    if (totalTokens === 0 && status === "running") return Promise.resolve();
    if (totalTokens === 0 && !this.runId && !error) return Promise.resolve();
    if (this.lastSavedTokens === totalTokens && this.lastSavedStatus === status) return this.saving;

    this.lastSavedTokens = totalTokens;
    this.lastSavedStatus = status;
    const endedAt = status === "running" ? null : new Date().toISOString();

    this.saving = this.saving.then(async () => {
      if (!this.runId) {
        this.runId = await recordAiRun({
          organizationId: this.organizationId,
          flow: this.flow,
          subject: { type: "session", id: this.sessionId },
          status,
          steps,
          tokens: totalTokens,
          error,
          startedAt: this.startedAt,
          endedAt,
        });
      } else {
        await updateAiRun(this.runId, { status, steps, tokens: totalTokens, error, endedAt });
      }
    });
    return this.saving;
  }
}
