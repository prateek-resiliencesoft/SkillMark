/**
 * Round 2 live-part STT: what to do with one ~10 s part after the STT call
 * (pure, no I/O — see src/server/round-two/live-part-stt.ts).
 *
 * Before this, a part whose STT failed with a 429 was logged as "silent/empty"
 * and marked done, so its words were lost for good, and per-minute 429 sleeps
 * held the only two queue slots, which is why the live transcript fell minutes behind.
 */

/** Concurrent live-part STT jobs (was 2). Override with ROUND2_LIVE_STT_CONCURRENCY (1–8). */
export const DEFAULT_LIVE_STT_CONCURRENCY = 5;
/** First try + retries for one part before it is given up (and logged). */
export const LIVE_PART_MAX_ATTEMPTS = 4;
/** Longest wait before re-trying one part. */
export const LIVE_PART_MAX_RETRY_DELAY_MS = 60_000;
/** A provider hint longer than this means a daily / long quota: retrying the part live won't help. */
export const LIVE_PART_LONG_QUOTA_MS = 2 * 60_000;
/** Per-call STT budget: rate-limit sleeps longer than this are skipped (the part is re-queued instead of holding a slot). */
export const LIVE_PART_STT_BUDGET_MS = 15_000;
/** After a part gives up on quota, skip new STT calls for this org for this long (stops hammering a dead key). */
export const LIVE_PART_QUOTA_COOLDOWN_MS = 2 * 60_000;

export function liveSttConcurrency(raw: string | undefined | null): number {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n)) return DEFAULT_LIVE_STT_CONCURRENCY;
  return Math.min(8, Math.max(1, Math.round(n)));
}

export type SttFailureKind = "rate_limit" | "auth" | "other";

/** Reads "retry in 31m51s", "retry in 23.4s", "retryDelay": "1911s", "retry-after: 30". */
export function parseRetryHintMs(text: string): number | null {
  const mins = text.match(/retry in\s+(\d+)\s*m(?:in(?:ute)?s?)?\s*(?:(\d+(?:\.\d+)?)\s*s)?/i);
  if (mins) return Math.ceil((Number(mins[1]) * 60 + Number(mins[2] ?? 0)) * 1000);
  const secs =
    text.match(/retry in\s+(\d+(?:\.\d+)?)\s*s/i) ??
    text.match(/"?retryDelay"?\s*:\s*"(\d+(?:\.\d+)?)s"/i) ??
    text.match(/retry-after:?\s*(\d+(?:\.\d+)?)/i);
  if (secs) return Math.ceil(Number(secs[1]) * 1000);
  return null;
}

/** Kind of STT failure from transcribeClips() failure strings ("gemini/org#1: Gemini transcribe 429: …"). */
export function classifySttFailures(failures: readonly string[]): { kind: SttFailureKind | null; retryAfterMs: number | null } {
  if (!failures.length) return { kind: null, retryAfterMs: null };
  const all = failures.join(" | ");
  const hints = failures.map(parseRetryHintMs).filter((n): n is number => n != null);
  const retryAfterMs = hints.length ? Math.min(...hints) : null;
  if (/\b429\b|quota|rate.?limit|RESOURCE_EXHAUSTED|too many requests|\b503\b/i.test(all)) return { kind: "rate_limit", retryAfterMs };
  if (/\b40[13]\b|api key not valid|invalid api key|unauthori[sz]ed|permission/i.test(all)) return { kind: "auth", retryAfterMs };
  return { kind: "other", retryAfterMs };
}

/** Backoff for retry #`attempt` (1 = first retry): the provider's hint if short, else 5 s → 15 s → 45 s, capped. */
export function livePartRetryDelayMs(attempt: number, hintMs: number | null): number {
  const backoff = 5_000 * 3 ** Math.max(0, attempt - 1);
  const base = hintMs != null && hintMs > 0 ? Math.max(hintMs + 500, 2_000) : backoff;
  return Math.min(LIVE_PART_MAX_RETRY_DELAY_MS, base);
}

export type LivePartSttSummary = {
  /** Clips with text. */
  clips: number;
  /** Speech segments found in the part. */
  segments: number;
  /** Segments no engine could transcribe. */
  unTranscribed: number;
  failures: readonly string[];
};

export type LivePartOutcome =
  | { action: "save"; partial: boolean }
  | { action: "silent" }
  | { action: "empty" }
  | { action: "retry"; delayMs: number; reason: string }
  | { action: "give_up"; reason: string; quota: boolean };

/**
 * `attempt` is 1 for the first try. Silence (no speech found) and engines that
 * returned empty text are final; a part where every speech segment failed is re-tried
 * on rate limits and transient errors, but never on bad keys or daily quotas.
 */
export function decideLivePartOutcome(res: LivePartSttSummary, attempt: number): LivePartOutcome {
  if (res.clips > 0) return { action: "save", partial: res.unTranscribed > 0 };
  if (res.segments === 0) return { action: "silent" };
  if (res.unTranscribed === 0) return { action: "empty" };
  const { kind, retryAfterMs } = classifySttFailures(res.failures);
  const reason = res.failures.slice(0, 2).join("; ").slice(0, 300) || "no STT engine returned text";
  if (kind === "auth") return { action: "give_up", reason: `STT key rejected: ${reason}`, quota: false };
  if (kind === "rate_limit" && retryAfterMs != null && retryAfterMs > LIVE_PART_LONG_QUOTA_MS) {
    return { action: "give_up", reason: `STT quota exhausted (retry in ~${Math.round(retryAfterMs / 60_000)} min): ${reason}`, quota: true };
  }
  if (attempt >= LIVE_PART_MAX_ATTEMPTS) {
    return { action: "give_up", reason: `gave up after ${attempt} attempts: ${reason}`, quota: kind === "rate_limit" };
  }
  return { action: "retry", delayMs: livePartRetryDelayMs(attempt, kind === "rate_limit" ? retryAfterMs : null), reason };
}
