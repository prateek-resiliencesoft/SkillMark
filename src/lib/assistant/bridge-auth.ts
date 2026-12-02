import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const g = globalThis as typeof globalThis & { __resiliencesoftInterviewAiAssistantDevSecret?: string };

export function getAssistantInternalSecret(): string | null {
  const s = process.env.ASSISTANT_INTERNAL_SECRET?.trim();
  if (s) return s;
  if (process.env.NODE_ENV !== "production") {
    g.__resiliencesoftInterviewAiAssistantDevSecret ??= randomBytes(32).toString("hex");
    return g.__resiliencesoftInterviewAiAssistantDevSecret;
  }
  return null;
}

export function verifyAssistantInternalHeader(headerVal: string | null): boolean {
  const expected = getAssistantInternalSecret();
  if (!expected || !headerVal) return false;
  const a = Buffer.from(headerVal);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Optional per-request HMAC signature binding payload integrity across hops. */
export function signBridgePayload(body: string, ts: string): string {
  const secret = getAssistantInternalSecret();
  if (!secret) throw new Error("ASSISTANT_INTERNAL_SECRET is not configured");
  return createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
}

export function verifyBridgeSignature(body: string, ts: string | null, sig: string | null): boolean {
  const secret = getAssistantInternalSecret();
  if (!secret || !ts || !sig) return false;
  const ageMs = Math.abs(Date.now() - Number(ts));
  if (!Number.isFinite(ageMs) || ageMs > 5 * 60_000) return false;
  const expected = signBridgePayload(body, ts);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
