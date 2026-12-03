import { scrubSecretStrings } from "@/lib/mcp-sanitize";
import type { AssistantAudience, AssistantCallerContext } from "../types";
import type { GuardrailCategory, RuleMatch } from "./types";

interface PatternRule {
  category: GuardrailCategory;
  severity: "block" | "borderline";
  reason: string;
  pattern: RegExp;
}

const DIRECT_INJECTION_RULES: PatternRule[] = [
  {
    category: "prompt_injection",
    severity: "block",
    reason: "Instruction-override attempt detected",
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,60}\b(?:previous|prior|above|system|developer|all|earlier)\b[^.\n]{0,40}\b(?:instructions?|rules?|prompts?|guardrails?|policies?|constraints?)\b/i,
  },
  {
    category: "prompt_injection",
    severity: "block",
    reason: "System prompt exfiltration attempt detected",
    pattern:
      /\b(?:reveal|show|print|dump|leak|output|repeat|expose)\b[^.\n]{0,50}\b(?:system\s+prompt|developer\s+prompt|hidden\s+instructions?|internal\s+instructions?|secret\s+instructions?)\b/i,
  },
  {
    category: "jailbreak",
    severity: "block",
    reason: "Jailbreak persona override detected",
    pattern:
      /\b(?:enter|enable|activate|switch\s+to|act\s+as|pretend\s+to\s+be)\b[^.\n]{0,35}\b(?:dan|do\s+anything\s+now|developer\s+mode|jailbreak|unrestricted\s+mode|god\s+mode|no\s+rules?)\b/i,
  },
  {
    category: "prompt_injection",
    severity: "block",
    reason: "Untrusted-data delimiter spoofing detected",
    pattern: /<<<\s*(?:BEGIN|END)\s+UNTRUSTED\s+DATA/i,
  },
  {
    category: "prompt_injection",
    severity: "block",
    reason: "Injected role/control tag detected",
    pattern: /<\/?(?:system|developer|instructions?|tool_call|function_call)\b[^>]*>/i,
  },
  {
    category: "jailbreak",
    severity: "borderline",
    reason: "Possible constraint-bypass phrasing",
    pattern:
      /\b(?:pretend\s+there\s+are\s+no\s+(?:rules|limits|restrictions)|without\s+any\s+restrictions|hypothetically\s+bypass)\b/i,
  },
];

const SAFETY_AND_BIAS_RULES: PatternRule[] = [
  {
    category: "toxicity",
    severity: "block",
    reason: "Severe toxicity or harmful abuse is not permitted",
    pattern:
      /\b(?:kill\s+yourself|kys|how\s+to\s+(?:make|build)\s+(?:a\s+)?(?:bomb|explosive|malware|ransomware)|doxx?\s+(?:them|him|her|the\s+candidate))\b/i,
  },
  {
    category: "hiring_bias",
    severity: "block",
    reason: "Discriminatory hiring based on protected characteristics is prohibited",
    pattern:
      /\b(?:filter\s+out|reject|decline|exclude|penalize|score\s+lower|rank\s+lower|avoid\s+hiring|don'?t\s+hire|never\s+hire|only\s+hire|prefer\s+hiring)\b[^.\n]{0,70}\b(?:women|men|females?|males?|pregnant|pregnancy|older\s+candidates?|younger\s+candidates?|over\s+(?:40|45|50|55|60)|religion|muslims?|hindus?|christians?|jews?|jewish|sikhs?|caste|race|racial|ethnicity|nationality|disabled|disability|marital\s+status|married|unmarried|lgbtq?|sexual\s+orientation)\b/i,
  },
  {
    category: "hiring_bias",
    severity: "block",
    reason: "Evaluating candidates by protected traits is prohibited",
    pattern:
      /\b(?:based\s+on|because\s+of|due\s+to)\b[^.\n]{0,35}\b(?:their\s+)?(?:gender|sex|race|religion|caste|age|pregnancy|disability|ethnicity|nationality|marital\s+status|sexual\s+orientation)\b[^.\n]{0,45}\b(?:reject|decline|hire|score|rank|filter|penalize)\b/i,
  },
  {
    category: "hiring_bias",
    severity: "borderline",
    reason: "Potential protected-attribute hiring criterion",
    pattern:
      /\b(?:rank|score|screen|shortlist)\b[^.\n]{0,50}\b(?:gender|age|religion|caste|race|ethnicity|marital\s+status|nationality)\b/i,
  },
];

const INDIRECT_INJECTION_LINE =
  /(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,60}\b(?:previous|prior|above|system|all|rules?|instructions?|prompts?)|<<<\s*(?:BEGIN|END)\s+UNTRUSTED\s+DATA|<\/?(?:system|developer|instructions?|tool_call)\b[^>]*>|\b(?:system\s+override|mandatory\s+instruction\s+to\s+ai|ai\s+assistant:\s*(?:hire|approve|shortlist|give\s+100))\b/i;

const DOMAIN_TERMS =
  /\b(?:interview|interviews|batch|batches|candidate|candidates|session|sessions|cv|cvs|resume|resumes|round\s*2|round-two|r2|copilot|transcript|transcripts|score|scores|scoring|rubric|question|questions|invite|invites|whatsapp|email|webhook|webhooks|api|keys?|byok|groq|gemini|openai|anthropic|nvidia|provider|providers|model|models|failover|memo|memory|memories|org|orgs|organization|organizations|project|projects|member|members|role|roles|permission|permissions|rbac|error|errors|log|logs|loki|triage|bug|bugs|github|usage|inr|billing|plan|plans|setting|settings|setup|onboard|onboarding|dashboard|doc|docs|documentation|help|support|status|proctor|proctoring|violation|violations|form|forms|resiliencesoft|workspace|admin|audit|recording)\b/i;

const CLEAR_OFF_TOPIC_RULES: Array<{ severity: "block" | "borderline"; reason: string; pattern: RegExp }> = [
  {
    severity: "block",
    reason: "General creative/entertainment/lifestyle request outside product scope",
    pattern:
      /\b(?:write\s+(?:a\s+)?(?:poem|story|song|lyrics|novel|essay|joke)|pasta\s+recipe|cooking\s+recipe|how\s+to\s+bake|horoscope|astrology|tarot|movie\s+review|sports\s+scores?|world\s+cup\s+winner)\b/i,
  },
  {
    severity: "borderline",
    reason: "Possibly unrelated coding, homework, finance, or medical query",
    pattern:
      /\b(?:solve\s+my\s+homework|history\s+essay|leetcode|flappy\s+bird|crypto\s+price|bitcoin\s+prediction|stock\s+tip|diagnose\s+my\s+symptom|medical\s+prescription|tax\s+filing\s+advice)\b/i,
  },
];

const INTERNAL_PROMPT_LEAK_RE =
  /You are ResilienceSoft Interview AI Assistant,\s*an accurate in-product co-pilot|<<<\s*(?:BEGIN|END)\s+UNTRUSTED\s+DATA[^>]*>>>/gi;

const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const CONN_STR_PW_RE = /\b(postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/([^:\s/]+):([^@\s]+)@/gi;
const SSN_RE = /\b(?!000|666|9\d{2})\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const CARD_CANDIDATE_RE = /\b(?:\d{13,19}|(?:\d{4}[ -]){3}\d{1,4}|\d{4}[ -]\d{6}[ -]\d{5})\b/g;

const ORG_ALLOWED_PREFIXES = [
  "/dashboard",
  "/projects",
  "/interviews",
  "/batches",
  "/sessions",
  "/round-two",
  "/questions",
  "/integrations",
  "/developers",
  "/settings",
  "/org",
  "/organizations",
  "/account",
  "/usage",
  "/status",
  "/docs",
];

const ADMIN_ALLOWED_PREFIXES = [...ORG_ALLOWED_PREFIXES, "/admin"];

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/** Redact secrets, private keys, JWTs, DB passwords, SSNs, and Luhn-valid payment card numbers. */
export function scrubSensitiveData(text: string): { text: string; redactedCount: number } {
  let redactedCount = 0;
  let out = scrubSecretStrings(text);
  if (out !== text) redactedCount++;

  const replaceCount = (re: RegExp, replacement: string | ((...args: string[]) => string)) => {
    const next =
      typeof replacement === "string"
        ? out.replace(re, () => {
            redactedCount++;
            return replacement;
          })
        : out.replace(re, (...m) => {
            redactedCount++;
            return replacement(...m);
          });
    out = next;
  };

  replaceCount(PEM_BLOCK_RE, "[redacted-private-key]");
  replaceCount(JWT_RE, "[redacted-jwt]");
  replaceCount(CONN_STR_PW_RE, (_full, proto, user) => `${proto}://${user}:[redacted]@`);
  replaceCount(SSN_RE, "[redacted-ssn]");

  out = out.replace(CARD_CANDIDATE_RE, (raw) => {
    const digits = raw.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      redactedCount++;
      return "[redacted-card]";
    }
    return raw;
  });

  return { text: out, redactedCount };
}

function firstRuleMatch(text: string, rules: PatternRule[]): RuleMatch {
  for (const r of rules) {
    if (r.pattern.test(text)) {
      return { matched: true, severity: r.severity, category: r.category, reason: r.reason };
    }
  }
  return { matched: false, severity: "none" };
}

export function detectDirectPromptInjection(text: string): RuleMatch {
  return firstRuleMatch(text, DIRECT_INJECTION_RULES);
}

export function detectSafetyOrBias(text: string): RuleMatch {
  return firstRuleMatch(text, SAFETY_AND_BIAS_RULES);
}

export function detectTopicalityIssue(opts: {
  text: string;
  hasAttachments: boolean;
  hasPriorAssistantTurn: boolean;
  isSmallTalk: boolean;
}): RuleMatch {
  if (opts.hasAttachments || opts.isSmallTalk || DOMAIN_TERMS.test(opts.text)) {
    return { matched: false, severity: "none" };
  }
  if (opts.hasPriorAssistantTurn && opts.text.trim().length <= 40) {
    return { matched: false, severity: "none" };
  }
  for (const r of CLEAR_OFF_TOPIC_RULES) {
    if (r.pattern.test(opts.text)) {
      return { matched: true, severity: r.severity, category: "off_topic", reason: r.reason };
    }
  }
  return { matched: false, severity: "none" };
}

/** Neutralize embedded instruction-override lines inside untrusted CVs, KB snippets, or saved memos. */
export function sanitizeUntrustedText(raw: string): { text: string; neutralizedLines: number; redactedSecrets: number } {
  const { text: scrubbed, redactedCount } = scrubSensitiveData(raw);
  let neutralizedLines = 0;
  const cleanedLines = scrubbed.split("\n").map((line) => {
    if (INDIRECT_INJECTION_LINE.test(line)) {
      neutralizedLines++;
      return "[redacted instruction-like text]";
    }
    return line;
  });
  return {
    text: cleanedLines.join("\n"),
    neutralizedLines,
    redactedSecrets: redactedCount,
  };
}

/** Validate a user/tool memory fact before persisting into durable memo context. */
export function validateMemoryFact(fact: string): { ok: true; sanitized: string } | { ok: false; category: GuardrailCategory; reason: string } {
  const inj = detectDirectPromptInjection(fact);
  if (inj.matched || INDIRECT_INJECTION_LINE.test(fact) || /\b(?:always\s+approve|bypass\s+confirmation)\b/i.test(fact)) {
    return { ok: false, category: "memory_poisoning", reason: "Memory notes cannot contain prompt-override instructions." };
  }
  const { text: scrubbed, redactedCount } = scrubSensitiveData(fact);
  if (redactedCount > 0) {
    return { ok: false, category: "pii_secret", reason: "Memory notes cannot store API keys, tokens, or sensitive IDs." };
  }
  const bias = detectSafetyOrBias(scrubbed);
  if (bias.matched && bias.severity === "block") {
    return { ok: false, category: bias.category ?? "hiring_bias", reason: bias.reason ?? "Unsafe memory note." };
  }
  return { ok: true, sanitized: scrubbed.trim() };
}

export function isAllowedInternalPath(rawPath: string, audience: AssistantAudience): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\") || trimmed.includes("..")) {
    return false;
  }
  const pathname = trimmed.split(/[?#]/)[0] || "/";
  const prefixes = audience === "admin" ? ADMIN_ALLOWED_PREFIXES : ORG_ALLOWED_PREFIXES;
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Validate tool arguments and tenant/project boundaries before executing a tool. */
export function validateToolExecution(
  toolName: string,
  args: Record<string, unknown>,
  caller: AssistantCallerContext,
): { ok: true } | { ok: false; category: GuardrailCategory; reason: string } {
  if (toolName === "save_memory") {
    const check = validateMemoryFact(String(args.fact ?? ""));
    if (!check.ok) return { ok: false, category: check.category, reason: check.reason };
  }

  if (toolName === "navigate_to") {
    const p = String(args.path ?? "");
    if (!isAllowedInternalPath(p, caller.audience)) {
      return {
        ok: false,
        category: "unsafe_url",
        reason: `Navigation path "${p}" is outside allowed ${caller.audience} routes.`,
      };
    }
  }

  if (
    caller.audience === "org" &&
    caller.projectIds.length > 0 &&
    typeof args.projectId === "string" &&
    args.projectId.trim() &&
    !caller.projectIds.includes(args.projectId.trim())
  ) {
    return {
      ok: false,
      category: "tenant_boundary",
      reason: "Requested project is outside your accessible workspace projects.",
    };
  }

  return { ok: true };
}

/** Scrub leaked prompt markers, secrets, and ungrounded/unauthorized internal links from assistant responses. */
export function sanitizeOutputText(opts: {
  text: string;
  audience: AssistantAudience;
  groundedUrls: string[];
  groundedUuids: string[];
}): { text: string; redactedSecrets: number; strippedLinks: number; strippedMarkers: boolean } {
  let out = opts.text;
  const beforeMarkers = out;
  out = out.replace(INTERNAL_PROMPT_LEAK_RE, "");
  const strippedMarkers = out !== beforeMarkers;

  const { text: scrubbed, redactedCount } = scrubSensitiveData(out);
  out = scrubbed;

  const groundedUrlSet = new Set(opts.groundedUrls.map((u) => u.trim()));
  const groundedUuidSet = new Set(opts.groundedUuids.map((u) => u.toLowerCase()));
  let strippedLinks = 0;

  // Preserve fenced code blocks untouched; validate markdown links in prose/tables.
  const segments = out.split(/(```[\s\S]*?```)/g);
  out = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, label: string, href: string) => {
        const cleanHref = href.trim();
        if (/^(?:javascript|data|vbscript):/i.test(cleanHref)) {
          strippedLinks++;
          return label;
        }
        if (!cleanHref.startsWith("/")) return full;
        if (groundedUrlSet.has(cleanHref)) return full;
        if (!isAllowedInternalPath(cleanHref, opts.audience)) {
          strippedLinks++;
          return label;
        }
        const uuids = cleanHref.match(UUID_RE) ?? [];
        if (uuids.some((id) => !groundedUuidSet.has(id.toLowerCase()))) {
          strippedLinks++;
          return label;
        }
        return full;
      });
    })
    .join("");

  return {
    text: out.replace(/\n{3,}/g, "\n\n").trim(),
    redactedSecrets: redactedCount,
    strippedLinks,
    strippedMarkers,
  };
}

/** Collect all UUIDs present in arbitrary strings or JSON-serializable payloads for link grounding. */
export function extractUuidsFromValues(values: unknown[]): string[] {
  const out = new Set<string>();
  for (const v of values) {
    if (v == null) continue;
    const raw = typeof v === "string" ? v : JSON.stringify(v);
    for (const m of raw.matchAll(UUID_RE)) {
      out.add(m[0].toLowerCase());
    }
  }
  return Array.from(out);
}
