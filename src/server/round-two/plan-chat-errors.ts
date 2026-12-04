/**
 * Round 2 plan chat: turn an AI failure into the right tRPC code and a message a
 * hiring manager can act on (pure apart from TRPCError).
 *
 * Before this, every failure (all keys on quota, a bad key, …) became a 500
 * "INTERNAL_SERVER_ERROR" with the raw provider text.
 */
import { TRPCError } from "@trpc/server";
import { classifyAiFailure } from "@/lib/ai/key-chain";
import { parseRetryHintMs } from "@/lib/round-two/live-part-retry";

export type PlanChatFailure = {
  kind: "quota" | "auth" | "other";
  code: "TOO_MANY_REQUESTS" | "PRECONDITION_FAILED" | "INTERNAL_SERVER_ERROR";
  message: string;
  retryAfterMs: number | null;
};

/** "about 32 minutes" / "about 25 seconds" / "about 2 hours". */
export function humanWait(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 90) return `about ${sec} second${sec === 1 ? "" : "s"}`;
  const min = Math.round(sec / 60);
  if (min < 90) return `about ${min} minute${min === 1 ? "" : "s"}`;
  const h = Math.round(min / 60);
  return `about ${h} hour${h === 1 ? "" : "s"}`;
}

function retryHintOf(err: unknown): number | null {
  const e = err as { retryAfterMs?: unknown; message?: unknown } | null;
  if (typeof e?.retryAfterMs === "number" && e.retryAfterMs > 0) return e.retryAfterMs;
  return parseRetryHintMs(typeof e?.message === "string" ? e.message : String(err ?? ""));
}

export function classifyPlanChatError(err: unknown): PlanChatFailure {
  const kind = classifyAiFailure(err);
  const raw = err instanceof Error ? err.message : String(err ?? "AI request failed");
  if (kind === "quota") {
    const retryAfterMs = retryHintOf(err);
    const daily = /per[\s_-]*day|PerDay|daily/i.test(raw) || (retryAfterMs != null && retryAfterMs > 10 * 60_000);
    const when = retryAfterMs != null ? ` Try again in ${humanWait(retryAfterMs)}` : daily ? " Free-tier daily limits reset at midnight Pacific time" : " Try again in a minute";
    return {
      kind,
      code: "TOO_MANY_REQUESTS",
      retryAfterMs,
      message:
        `The AI quota for your keys is used up${daily ? " for today" : " for now"}.${when}, or add a backup key (e.g. a paid Gemini key or an OpenAI-compatible key under Custom) in Settings → AI.`,
    };
  }
  if (kind === "auth") {
    return {
      kind,
      code: "PRECONDITION_FAILED",
      retryAfterMs: null,
      message: "Your AI provider rejected the saved key (invalid, disabled or not allowed for this model). Check or replace it in Settings → AI.",
    };
  }
  return { kind: "other", code: "INTERNAL_SERVER_ERROR", retryAfterMs: null, message: raw || "AI request failed" };
}

export function planChatErrorToTrpc(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  const f = classifyPlanChatError(err);
  return new TRPCError({ code: f.code, message: f.message, cause: err instanceof Error ? err : undefined });
}
