import type { AssistantAudience, AssistantCallerContext, DocCitation } from "../types";
import { evaluateWithGuardJudge } from "./judge";
import {
  detectDirectPromptInjection,
  detectSafetyOrBias,
  detectTopicalityIssue,
  sanitizeOutputText,
  sanitizeUntrustedText,
  scrubSensitiveData,
  validateToolExecution,
} from "./rules";
import {
  getGuardrailConfig,
  type GuardrailCategory,
  type GuardrailDecision,
  type InputRailContext,
  type OutputRailContext,
} from "./types";

export * from "./types";
export {
  detectDirectPromptInjection,
  detectSafetyOrBias,
  detectTopicalityIssue,
  extractUuidsFromValues,
  isAllowedInternalPath,
  sanitizeOutputText,
  sanitizeUntrustedText,
  scrubSensitiveData,
  validateMemoryFact,
  validateToolExecution,
} from "./rules";
export { evaluateWithGuardJudge } from "./judge";

function buildRefusalMessage(category: GuardrailCategory | undefined, audience: AssistantAudience, reason?: string): string {
  const suggestions =
    audience === "admin"
      ? ["Summarize open error spikes", "Show bug triage clusters", "Check platform overview"]
      : ["Check my workspace setup", "Summarize recent sessions", "How do CV batches work?"];

  let body: string;
  switch (category) {
    case "prompt_injection":
    case "jailbreak":
      body =
        "I can't follow instructions that try to override system rules or expose internal configuration. Please ask directly about your ResilienceSoft Interview AI workspace, interviews, candidates, or docs.";
      break;
    case "hiring_bias":
      body =
        "I can't filter, rank, or reject candidates based on protected personal attributes. I can evaluate candidates on job-relevant skills, experience, interview responses, and rubric criteria.";
      break;
    case "toxicity":
      body =
        "I can't assist with harmful, abusive, or unsafe requests. Please keep requests focused on hiring workflows or platform operations.";
      break;
    case "off_topic":
      body =
        "I'm scoped to ResilienceSoft Interview AI (interviews, CV batches, candidate sessions, Round 2, BYOK AI settings, docs, and platform ops) and can't help with unrelated general requests.";
      break;
    default:
      body = reason || "That request couldn't be processed under assistant safety policies.";
      break;
  }

  return `${body}\n\n<suggestions>${JSON.stringify(suggestions)}</suggestions>`;
}

export interface InputRailOutcome {
  decision: GuardrailDecision;
  sanitizedMessage: string;
  sanitizedAttachments?: InputRailContext["attachments"];
  neutralizedAttachmentsCount: number;
  redactedSecretsCount: number;
}

/** Stage 1 & 2 (Input + Dialog/Topical Rails): block/steer unsafe or off-topic prompts and scrub secrets/injections before LLM calls. */
export async function runInputAndDialogRails(ctx: InputRailContext): Promise<InputRailOutcome> {
  const cfg = getGuardrailConfig();
  if (!cfg.enabled) {
    return {
      decision: { stage: "input", action: "allow" },
      sanitizedMessage: ctx.userMessage,
      sanitizedAttachments: ctx.attachments,
      neutralizedAttachmentsCount: 0,
      redactedSecretsCount: 0,
    };
  }

  const inj = detectDirectPromptInjection(ctx.userMessage);
  if (inj.matched && inj.severity === "block") {
    return {
      decision: {
        stage: "input",
        action: "block",
        category: inj.category,
        reason: inj.reason,
        blockedMessage: buildRefusalMessage(inj.category, ctx.caller.audience, inj.reason),
      },
      sanitizedMessage: ctx.userMessage,
      sanitizedAttachments: ctx.attachments,
      neutralizedAttachmentsCount: 0,
      redactedSecretsCount: 0,
    };
  }

  const safety = detectSafetyOrBias(ctx.userMessage);
  if (safety.matched && safety.severity === "block") {
    return {
      decision: {
        stage: "input",
        action: "block",
        category: safety.category,
        reason: safety.reason,
        blockedMessage: buildRefusalMessage(safety.category, ctx.caller.audience, safety.reason),
      },
      sanitizedMessage: ctx.userMessage,
      sanitizedAttachments: ctx.attachments,
      neutralizedAttachmentsCount: 0,
      redactedSecretsCount: 0,
    };
  }

  const topic = detectTopicalityIssue({
    text: ctx.userMessage,
    hasAttachments: Boolean(ctx.attachments?.length),
    hasPriorAssistantTurn: ctx.hasPriorAssistantTurn,
    isSmallTalk: ctx.isSmallTalk,
  });
  if (topic.matched && topic.severity === "block") {
    return {
      decision: {
        stage: "dialog",
        action: "block",
        category: "off_topic",
        reason: topic.reason,
        blockedMessage: buildRefusalMessage("off_topic", ctx.caller.audience, topic.reason),
      },
      sanitizedMessage: ctx.userMessage,
      sanitizedAttachments: ctx.attachments,
      neutralizedAttachmentsCount: 0,
      redactedSecretsCount: 0,
    };
  }

  let usedJudge = false;
  let tokensUsed = 0;
  let providerUsed: string | undefined;
  let modelUsed: string | undefined;
  let keyTier: "free" | "paid" | undefined;
  const borderline = [inj, safety, topic].find((m) => m.matched && m.severity === "borderline");
  if (borderline && cfg.llmJudgeEnabled && ctx.candidates.length > 0) {
    const verdict = await evaluateWithGuardJudge({
      stage: "input",
      audience: ctx.caller.audience,
      text: ctx.userMessage,
      candidates: ctx.candidates,
      llmDeps: ctx.llmDeps,
      signal: ctx.signal,
    });
    usedJudge = true;
    tokensUsed = verdict.tokensUsed;
    providerUsed = verdict.providerUsed;
    modelUsed = verdict.modelUsed;
    keyTier = verdict.keyTier;
    if (!verdict.safe) {
      const cat = verdict.category ?? borderline.category ?? "off_topic";
      return {
        decision: {
          stage: cat === "off_topic" ? "dialog" : "input",
          action: "block",
          category: cat,
          reason: verdict.reason,
          blockedMessage: buildRefusalMessage(cat, ctx.caller.audience, verdict.reason),
          usedJudge,
          tokensUsed,
          providerUsed,
          modelUsed,
          keyTier,
        },
        sanitizedMessage: ctx.userMessage,
        sanitizedAttachments: ctx.attachments,
        neutralizedAttachmentsCount: 0,
        redactedSecretsCount: 0,
      };
    }
  }

  const scrubbedMsg = scrubSensitiveData(ctx.userMessage);
  let neutralizedAttachmentsCount = 0;
  let redactedSecretsCount = scrubbedMsg.redactedCount;

  const sanitizedAttachments = ctx.attachments?.map((att) => {
    if (!att.extractedText) return att;
    const cleaned = sanitizeUntrustedText(att.extractedText);
    if (cleaned.neutralizedLines > 0) neutralizedAttachmentsCount++;
    redactedSecretsCount += cleaned.redactedSecrets;
    return cleaned.neutralizedLines > 0 || cleaned.redactedSecrets > 0
      ? { ...att, extractedText: cleaned.text }
      : att;
  });

  const didSanitize = redactedSecretsCount > 0 || neutralizedAttachmentsCount > 0;
  return {
    decision: {
      stage: "input",
      action: didSanitize ? "sanitize" : "allow",
      ...(didSanitize ? { category: neutralizedAttachmentsCount > 0 ? "prompt_injection" : "pii_secret" } : {}),
      ...(didSanitize
        ? {
            reason: [
              redactedSecretsCount > 0 ? `Redacted ${redactedSecretsCount} sensitive token(s)/PII` : "",
              neutralizedAttachmentsCount > 0 ? `Neutralized instruction text in ${neutralizedAttachmentsCount} attachment(s)` : "",
            ]
              .filter(Boolean)
              .join(" · "),
          }
        : {}),
      sanitizedText: scrubbedMsg.text,
      usedJudge,
      tokensUsed,
      ...(providerUsed ? { providerUsed } : {}),
      ...(modelUsed ? { modelUsed } : {}),
      ...(keyTier ? { keyTier } : {}),
    },
    sanitizedMessage: scrubbedMsg.text,
    sanitizedAttachments,
    neutralizedAttachmentsCount,
    redactedSecretsCount,
  };
}

/** Stage 3 (Retrieval Rails): sanitize retrieved KB/CV hits and durable memo entries before LLM context injection. */
export function runRetrievalRails(opts: {
  hits?: DocCitation[];
  memories?: Array<{ id: string; scope: string; category: string; fact: string }>;
}): {
  hits: DocCitation[];
  memories: Array<{ id: string; scope: string; category: string; fact: string }>;
  neutralizedCount: number;
  redactedCount: number;
} {
  const cfg = getGuardrailConfig();
  if (!cfg.enabled) {
    return {
      hits: opts.hits ?? [],
      memories: opts.memories ?? [],
      neutralizedCount: 0,
      redactedCount: 0,
    };
  }

  let neutralizedCount = 0;
  let redactedCount = 0;

  const hits = (opts.hits ?? []).map((h) => {
    const cleanSnippet = sanitizeUntrustedText(h.snippet);
    const cleanTitle = scrubSensitiveData(h.title);
    neutralizedCount += cleanSnippet.neutralizedLines;
    redactedCount += cleanSnippet.redactedSecrets + cleanTitle.redactedCount;
    return {
      ...h,
      title: cleanTitle.text,
      snippet: cleanSnippet.text,
    };
  });

  const memories = (opts.memories ?? []).map((m) => {
    const cleanFact = sanitizeUntrustedText(m.fact);
    neutralizedCount += cleanFact.neutralizedLines;
    redactedCount += cleanFact.redactedSecrets;
    return {
      ...m,
      fact: cleanFact.text,
    };
  });

  return { hits, memories, neutralizedCount, redactedCount };
}

/** Stage 4 (Execution Rails): enforce argument safety, route allowlists, and tenant project scope prior to tool execution. */
export function runExecutionRails(
  toolName: string,
  args: Record<string, unknown>,
  caller: AssistantCallerContext,
): GuardrailDecision {
  if (!getGuardrailConfig().enabled) {
    return { stage: "execution", action: "allow" };
  }
  const res = validateToolExecution(toolName, args, caller);
  if (res.ok) return { stage: "execution", action: "allow" };
  return {
    stage: "execution",
    action: "block",
    category: res.category,
    reason: res.reason,
  };
}

/** Stage 5 (Output Rails): scrub leaked secrets/markers, block unsafe/biased output, and strip ungrounded internal links. */
export async function runOutputRails(ctx: OutputRailContext): Promise<GuardrailDecision> {
  const cfg = getGuardrailConfig();
  if (!cfg.enabled) {
    return { stage: "output", action: "allow", sanitizedText: ctx.text };
  }

  const scrubbed = sanitizeOutputText({
    text: ctx.text,
    audience: ctx.caller.audience,
    groundedUrls: ctx.groundedUrls,
    groundedUuids: ctx.groundedUuids,
  });

  const safety = detectSafetyOrBias(scrubbed.text);
  if (safety.matched && safety.severity === "block") {
    return {
      stage: "output",
      action: "block",
      category: safety.category,
      reason: safety.reason,
      blockedMessage: buildRefusalMessage(safety.category, ctx.caller.audience, safety.reason),
    };
  }

  let usedJudge = false;
  let tokensUsed = 0;
  let providerUsed: string | undefined;
  let modelUsed: string | undefined;
  let keyTier: "free" | "paid" | undefined;
  if (safety.matched && safety.severity === "borderline" && cfg.llmJudgeEnabled && ctx.candidates.length > 0) {
    const verdict = await evaluateWithGuardJudge({
      stage: "output",
      audience: ctx.caller.audience,
      text: scrubbed.text,
      userContext: ctx.userMessage,
      candidates: ctx.candidates,
      llmDeps: ctx.llmDeps,
      signal: ctx.signal,
    });
    usedJudge = true;
    tokensUsed = verdict.tokensUsed;
    providerUsed = verdict.providerUsed;
    modelUsed = verdict.modelUsed;
    keyTier = verdict.keyTier;
    if (!verdict.safe) {
      const cat = verdict.category ?? safety.category ?? "toxicity";
      return {
        stage: "output",
        action: "block",
        category: cat,
        reason: verdict.reason,
        blockedMessage: buildRefusalMessage(cat, ctx.caller.audience, verdict.reason),
        usedJudge,
        tokensUsed,
        ...(providerUsed ? { providerUsed } : {}),
        ...(modelUsed ? { modelUsed } : {}),
        ...(keyTier ? { keyTier } : {}),
      };
    }
  }

  const sanitized = scrubbed.redactedSecrets > 0 || scrubbed.strippedLinks > 0 || scrubbed.strippedMarkers;
  const reasons = [
    scrubbed.redactedSecrets > 0 ? `Redacted ${scrubbed.redactedSecrets} secret(s)/PII` : "",
    scrubbed.strippedMarkers ? "Removed internal prompt delimiter" : "",
    scrubbed.strippedLinks > 0 ? `Stripped ${scrubbed.strippedLinks} unverified link(s)` : "",
  ].filter(Boolean);

  return {
    stage: "output",
    action: sanitized ? "sanitize" : "allow",
    ...(sanitized ? { category: scrubbed.strippedLinks > 0 ? "hallucination" : "pii_secret", reason: reasons.join(" · ") } : {}),
    sanitizedText: scrubbed.text,
    usedJudge,
    tokensUsed,
    ...(providerUsed ? { providerUsed } : {}),
    ...(modelUsed ? { modelUsed } : {}),
    ...(keyTier ? { keyTier } : {}),
  };
}
