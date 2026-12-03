/**
 * Strip secrets / credential material from MCP tool payloads before they reach an AI client.
 * Defense in depth: tools should already avoid secrets; this catches leaks.
 */

const BLOCKED_KEYS = new Set(
  [
    "apikey",
    "apikeys",
    "api_key",
    "api_keys",
    "apisecret",
    "api_secret",
    "secret",
    "secrets",
    "password",
    "passwd",
    "privatekey",
    "private_key",
    "accesstoken",
    "access_token",
    "refreshtoken",
    "refresh_token",
    "idtoken",
    "id_token",
    "clientsecret",
    "client_secret",
    "webhooksecret",
    "webhook_secret",
    "signingsecret",
    "auth_secret",
    "authsecret",
    "keyhash",
    "key_hash",
    "encrypted_password",
    "content_base64",
    "contentbase64",
    "authorization",
    "cookie",
    "set-cookie",
    "invitetoken", // raw token field — use invite_url instead
    "invite_token",
  ].map((k) => k.toLowerCase()),
);

/** Full credential-looking strings (never send these to an LLM). */
const SECRET_VALUE =
  /\b(?:rsi_(?:live|test)_[A-Za-z0-9]+|sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{10,}|Bearer\s+rsi_(?:live|test)_[A-Za-z0-9]+|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b|enc:v1:[A-Za-z0-9+/]+=*/gi;

function keyBlocked(key: string): boolean {
  const k = key.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  if (BLOCKED_KEYS.has(k)) return true;
  // *secret*, *password*, *credential* (but not "secretCount" style false positives — keep simple)
  if (/secret|password|passwd|credential|privatekey/.test(k)) return true;
  return false;
}

function scrubString(s: string): string {
  return s.replace(SECRET_VALUE, "[redacted]");
}

/** Redact known API key, token, and encrypted-blob patterns from arbitrary text. */
export function scrubSecretStrings(s: string): string {
  return scrubString(s);
}

/**
 * Deep-clone JSON-safe data with secrets removed/redacted.
 * Non-JSON values (bigint, function, undefined) are dropped.
 */
export function sanitizeForMcpAgent(input: unknown, depth = 0): unknown {
  if (depth > 40) return "[truncated]";
  if (input == null) return input;
  if (typeof input === "string") return scrubString(input);
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (typeof input !== "object") return undefined;
  if (Array.isArray(input)) {
    return input.map((v) => sanitizeForMcpAgent(v, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (keyBlocked(k)) {
      out[k] = "[redacted]";
      continue;
    }
    // Masked UI hints like "sk-ab…xyz" still leak key prefixes — strip for agents.
    if (/apikeyhint/i.test(k.replace(/[^a-zA-Z0-9]/g, ""))) {
      out[k] = "[redacted]";
      continue;
    }
    const cleaned = sanitizeForMcpAgent(v, depth + 1);
    if (cleaned !== undefined) out[k] = cleaned;
  }
  return out;
}
