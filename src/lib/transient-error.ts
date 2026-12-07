/**
 * Classify a tRPC / fetch failure on the candidate link pages: a transient one (server
 * restarting during a deploy, 5xx, 429, network drop) is retried automatically behind a
 * "We're updating — retrying…" screen; a real answer (4xx: invalid / expired link) is shown.
 */

/** Delay before retry `attempt` (0-based): 1s, 2s, 4s … capped at 10s. */
export function transientRetryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** Math.max(0, attempt), 10_000);
}

/** Background poll while the updating screen is shown (after the fast retries ran out). */
export const TRANSIENT_POLL_MS = 5_000;

export function httpStatusOfError(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const data = (err as { data?: { httpStatus?: unknown } | null }).data;
  if (data && typeof data.httpStatus === "number") return data.httpStatus;
  const shape = (err as { shape?: { data?: { httpStatus?: unknown } } | null }).shape;
  if (shape?.data && typeof shape.data.httpStatus === "number") return shape.data.httpStatus;
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

/**
 * True for 5xx / 429 / network failures (no HTTP status: fetch failed, HTML 502 page from
 * the proxy that is not tRPC JSON). False for any other 4xx (the server answered).
 */
export function isTransientError(err: unknown): boolean {
  if (!err) return false;
  const status = httpStatusOfError(err);
  if (status === null) return true;
  return status >= 500 || status === 429;
}
