import { FLOW_LABELS, type ReasoningStep } from "@/lib/ai/graph/types";
import type { CatalogModel } from "./suitability";
import { estimateUsdFromIoTokens, formatInr, usdToInr } from "./pricing";

export type UsagePeriod = "last7" | "last30" | "thisMonth" | "last90";

export type AiRunRow = {
  id: string;
  flow: string;
  status: string;
  tokens: number;
  steps: ReasoningStep[] | null;
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  subjectType: string | null;
  subjectId: string | null;
};

export type ModelUsageBucket = {
  modelId: string;
  provider: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  /** Tokens from paid keys (₹ billable). */
  paidTokens: number;
  /** Tokens from free-tier keys (₹0). */
  freeTokens: number;
  calls: number;
  inputUsdPerMtok: number | null;
  outputUsdPerMtok: number | null;
  inputCostUsd: number | null;
  outputCostUsd: number | null;
  estimateUsd: number | null;
  estimateInr: number | null;
  estimateInrLabel: string;
  inputCostInrLabel: string;
  outputCostInrLabel: string;
  /** True when in/out split was guessed (legacy total-only steps). */
  splitEstimated: boolean;
};

export type FlowUsageBucket = {
  flow: string;
  label: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  errors: number;
  estimateUsd: number | null;
  estimateInr: number | null;
  estimateInrLabel: string;
};

export type DailyUsagePoint = {
  date: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  estimateInr: number;
};

export type ConnectedProviderMeta = {
  provider: string;
  connected: boolean;
  source: "org" | "env" | "none";
  keyCount: number;
  keyTiers: ("free" | "paid")[];
  tierSummary: "free" | "paid" | "mixed" | "env" | "none";
  configuredModel: string | null;
  voiceModel?: string | null;
  hasCustomBaseUrl: boolean;
  routedTasks: string[];
};

export type ProviderInventoryItem = ConnectedProviderMeta & {
  used: boolean;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  paidTokens: number;
  freeTokens: number;
  calls: number;
  flows: { flow: string; label: string; tokens: number }[];
  estimateUsd: number | null;
  estimateInr: number | null;
  estimateInrLabel: string;
  lastUsedAt: string | null;
};

export type AggregateUsageOptions = {
  configuredModelProviders?: ReadonlyMap<string, string> | Record<string, string>;
  connectedProviders?: ConnectedProviderMeta[];
};

function flowLabel(flow: string): string {
  return (
    (FLOW_LABELS as Record<string, string>)[flow] ??
    flow
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function toModelProviderMap(
  input?: ReadonlyMap<string, string> | Record<string, string>,
): ReadonlyMap<string, string> | undefined {
  if (!input) return undefined;
  if (input instanceof Map) return input;
  return new Map(Object.entries(input));
}

/** Guess provider from a model id when catalog has no row. */
export function guessProvider(modelId: string): string {
  const colon = modelId.indexOf(":");
  if (colon > 0 && /^(openai|gemini|groq|anthropic|nvidia|custom)$/i.test(modelId.slice(0, colon))) {
    return modelId.slice(0, colon).toLowerCase();
  }
  const m = modelId.toLowerCase();
  if (m.includes("gemini") || m.startsWith("models/gemini")) return "gemini";
  if (m.includes("claude")) return "anthropic";
  if (
    m.includes("groq") ||
    m.includes("gpt-oss") ||
    m.includes("llama-3") ||
    m.includes("llama3") ||
    m.includes("llama-4") ||
    m.startsWith("meta-llama/") ||
    m.startsWith("qwen") ||
    m.includes("mixtral") ||
    m.includes("whisper-large") ||
    m.includes("deepseek-r1-distill") ||
    m.startsWith("canopylabs/") ||
    m.startsWith("moonshotai/")
  ) {
    return "groq";
  }
  if (m.includes("nvidia") || m.startsWith("meta/") || m.startsWith("nvidia/")) return "nvidia";
  if (m.includes("gpt") || m.includes("whisper") || m.includes("o1") || m.includes("o3") || m.includes("o4") || m.includes("text-embedding")) {
    return "openai";
  }
  return "custom";
}

function normalizeCatalogModelId(modelId: string): string {
  const colon = modelId.indexOf(":");
  if (colon > 0 && /^(openai|gemini|groq|anthropic|nvidia|custom)$/i.test(modelId.slice(0, colon))) {
    return modelId.slice(colon + 1);
  }
  return modelId;
}

function catalogRate(
  catalog: CatalogModel[],
  modelId: string,
  providerHint?: string,
  configuredModelProviders?: ReadonlyMap<string, string>,
): { provider: string; modelId: string; inRate: number | null; outRate: number | null } {
  const cleanId = normalizeCatalogModelId(modelId);
  const configuredProvider = !providerHint ? configuredModelProviders?.get(cleanId) : undefined;
  const preferred = providerHint || configuredProvider;
  const hit =
    (preferred ? catalog.find((c) => c.provider === preferred && c.modelId === cleanId) : undefined) ??
    (!preferred ? catalog.find((c) => c.modelId === cleanId) : undefined);
  if (hit) {
    return {
      provider: preferred || hit.provider,
      modelId: cleanId,
      inRate: hit.inputUsdPerMtok ?? null,
      outRate: hit.outputUsdPerMtok ?? null,
    };
  }
  return { provider: preferred || guessProvider(modelId), modelId: cleanId, inRate: null, outRate: null };
}

/**
 * Cost from real input/output tokens × catalog $/MTok (OpenAI list-price formula).
 * When only a total is known, fall back to ~70% input / 30% output.
 */
export function estimateUsdForTokens(
  tokens: number,
  inRate: number | null,
  outRate: number | null,
  inputTokens?: number,
  outputTokens?: number,
): number | null {
  const hasIo =
    inputTokens != null &&
    outputTokens != null &&
    (inputTokens > 0 || outputTokens > 0 || tokens <= 0);
  const inn = hasIo ? Math.max(0, inputTokens!) : tokens * 0.7;
  const out = hasIo ? Math.max(0, outputTokens!) : tokens * 0.3;
  return estimateUsdFromIoTokens(inn, out, inRate, outRate);
}

type Attr = {
  modelId: string;
  providerHint?: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
  splitEstimated: boolean;
  /** Only paid-key (or legacy/env) tokens contribute to ₹ cost. */
  billable: boolean;
  /**
   * True when billable only because the step lacked free/paid fields
   * (pre-tier runs). Can be downgraded to free when org provider keys are all free.
   */
  legacyAssumedPaid: boolean;
};

function pushModelAttrs(
  attrs: Attr[],
  models: string[],
  inputTokens: number,
  outputTokens: number,
  calls: number,
  splitEstimated: boolean,
  billable: boolean,
  legacyAssumedPaid = false,
  providers?: string[],
) {
  const list = models.length ? models : ["unknown"];
  const tokens = inputTokens + outputTokens;
  const eachTok = tokens / list.length;
  const eachIn = inputTokens / list.length;
  const eachOut = outputTokens / list.length;
  list.forEach((modelId, i) => {
    attrs.push({
      modelId,
      providerHint: providers?.[i] || providers?.[0],
      tokens: eachTok,
      inputTokens: eachIn,
      outputTokens: eachOut,
      calls,
      splitEstimated,
      billable,
      legacyAssumedPaid,
    });
  });
}

function attributeRun(run: AiRunRow): Attr[] {
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const attrs: Attr[] = [];
  let stepped = 0;
  for (const s of steps) {
    const tok = Math.max(0, s.tokens ?? 0);
    const prompt = s.promptTokens;
    const completion = s.completionTokens;
    const hasIo = prompt != null || completion != null;
    const hasTier =
      s.paidPromptTokens != null ||
      s.paidCompletionTokens != null ||
      s.freePromptTokens != null ||
      s.freeCompletionTokens != null;
    const models = s.models?.filter(Boolean) ?? [];
    const providers = s.providers?.filter(Boolean);
    if (!tok && !hasIo && !hasTier && !models.length) continue;

    if (hasTier) {
      const paidIn = Math.max(0, s.paidPromptTokens ?? 0);
      const paidOut = Math.max(0, s.paidCompletionTokens ?? 0);
      const freeIn = Math.max(0, s.freePromptTokens ?? 0);
      const freeOut = Math.max(0, s.freeCompletionTokens ?? 0);
      const tierSum = paidIn + paidOut + freeIn + freeOut;
      // Extra tokens present in step.tokens (e.g. Gemini thinking/thoughts tokens counted in
      // total_tokens but omitted from completion_tokens on older runs) belong to this step's
      // own model and tier — not an "unknown" / "custom" remainder bucket.
      const extraOut = Math.max(0, tok - tierSum);
      const paidExtraOut = paidIn + paidOut > 0 ? extraOut : 0;
      const freeExtraOut = paidIn + paidOut === 0 && freeIn + freeOut > 0 ? extraOut : 0;
      const paidOutTotal = paidOut + paidExtraOut;
      const freeOutTotal = freeOut + freeExtraOut;
      if (paidIn > 0 || paidOutTotal > 0) {
        pushModelAttrs(attrs, models, paidIn, paidOutTotal, 1, false, true, false, providers);
        stepped += paidIn + paidOutTotal;
      }
      if (freeIn > 0 || freeOutTotal > 0) {
        pushModelAttrs(
          attrs,
          models,
          freeIn,
          freeOutTotal,
          paidIn + paidOutTotal > 0 ? 0 : 1,
          false,
          false,
          false,
          providers,
        );
        stepped += freeIn + freeOutTotal;
      }
      if (tierSum === 0 && tok > 0) {
        const fallbackIn = hasIo ? Math.max(0, prompt ?? 0) : tok * 0.7;
        const fallbackOut = hasIo ? Math.max(0, tok - fallbackIn) : tok * 0.3;
        pushModelAttrs(attrs, models, fallbackIn, fallbackOut, 1, !hasIo, true, true, providers);
        stepped += fallbackIn + fallbackOut;
      }
      continue;
    }

    // Legacy steps (no key-tier fields): assume paid unless caller reclassifies via freeOnlyProviders.
    const inputTokens = hasIo ? Math.max(0, prompt ?? 0) : tok * 0.7;
    const rawOut = hasIo ? Math.max(0, completion ?? 0) : tok * 0.3;
    const outputTokens = Math.max(rawOut, tok - inputTokens);
    pushModelAttrs(attrs, models, inputTokens, outputTokens, 1, !hasIo, true, true, providers);
    stepped += inputTokens + outputTokens || tok;
  }
  const remainder = Math.max(0, (run.tokens ?? 0) - stepped);
  if (remainder > 0) {
    pushModelAttrs(
      attrs,
      ["unknown"],
      remainder * 0.7,
      remainder * 0.3,
      attrs.length ? 0 : 1,
      true,
      true,
      true,
    );
  }
  return attrs;
}

function moneyLabel(
  usd: number | null,
  usdInr: number,
): { estimateUsd: number | null; estimateInr: number | null; estimateInrLabel: string } {
  if (usd == null || !Number.isFinite(usd)) {
    return { estimateUsd: null, estimateInr: null, estimateInrLabel: "₹ —" };
  }
  const inr = usdToInr(usd, usdInr);
  return { estimateUsd: usd, estimateInr: inr, estimateInrLabel: formatInr(inr) };
}

function sideCostLabel(usd: number | null, usdInr: number): string {
  if (usd == null || !Number.isFinite(usd)) return "₹ —";
  return formatInr(usdToInr(usd, usdInr));
}

export function resolveUsageRange(period: UsagePeriod): { start: Date; end: Date } {
  const end = new Date();
  if (period === "last7") {
    const start = new Date(end);
    start.setDate(start.getDate() - 7);
    return { start, end };
  }
  if (period === "last30") {
    const start = new Date(end);
    start.setDate(start.getDate() - 30);
    return { start, end };
  }
  if (period === "last90") {
    const start = new Date(end);
    start.setDate(start.getDate() - 90);
    return { start, end };
  }
  return { start: new Date(end.getFullYear(), end.getMonth(), 1), end };
}

/**
 * Providers whose org Settings → AI key badges are all Free (≥1 key).
 * Usage for these providers is tokens-only (no ₹), driven by the live badge —
 * including older runs that stored paid* fields before the badge flip.
 */
export type FreeOnlyProviders = ReadonlySet<string>;

/** Billable? Live Free badges win over stored step paid/free splits. */
export function isUsageBillable(
  attr: { billable: boolean; legacyAssumedPaid?: boolean },
  provider: string,
  freeOnlyProviders: FreeOnlyProviders,
): boolean {
  if (freeOnlyProviders.has(provider)) return false;
  return attr.billable;
}

export function aggregateAiUsage(
  runs: AiRunRow[],
  catalog: CatalogModel[],
  usdInr: number,
  range: { start: Date; end: Date },
  freeOnlyProviders: FreeOnlyProviders = new Set(),
  options?: AggregateUsageOptions,
) {
  const configuredModels = toModelProviderMap(options?.configuredModelProviders);
  const modelMap = new Map<
    string,
    {
      provider: string;
      tokens: number;
      inputTokens: number;
      outputTokens: number;
      paidTokens: number;
      freeTokens: number;
      calls: number;
      inRate: number | null;
      outRate: number | null;
      inputCostUsd: number | null;
      outputCostUsd: number | null;
      usd: number | null;
      splitEstimated: boolean;
    }
  >();
  const flowMap = new Map<
    string,
    {
      tokens: number;
      inputTokens: number;
      outputTokens: number;
      paidTokens: number;
      runs: number;
      errors: number;
      usd: number | null;
    }
  >();
  const dayMap = new Map<
    string,
    { tokens: number; inputTokens: number; outputTokens: number; runs: number; usd: number }
  >();
  const providerFlowTokens = new Map<string, Map<string, number>>();
  const providerLastUsedAt = new Map<string, string>();

  let totalTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalPaidTokens = 0;
  let totalFreeTokens = 0;
  let totalRuns = 0;
  let totalErrors = 0;
  let totalUsd = 0;
  let totalInputCostUsd = 0;
  let totalOutputCostUsd = 0;
  let pricedBillableTokens = 0;
  let billableTokens = 0;
  let measuredIoTokens = 0;

  for (const run of runs) {
    totalRuns++;
    if (run.status === "error") totalErrors++;
    const toks = Math.max(0, run.tokens ?? 0);
    totalTokens += toks;

    const flow = run.flow || "unknown";
    const f = flowMap.get(flow) ?? {
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      paidTokens: 0,
      runs: 0,
      errors: 0,
      usd: 0,
    };
    f.tokens += toks;
    f.runs += 1;
    if (run.status === "error") f.errors += 1;

    const day = run.startedAt.slice(0, 10);
    const d = dayMap.get(day) ?? { tokens: 0, inputTokens: 0, outputTokens: 0, runs: 0, usd: 0 };
    d.tokens += toks;
    d.runs += 1;

    let runUsd = 0;
    let runInCost = 0;
    let runOutCost = 0;
    let runIn = 0;
    let runOut = 0;
    let runBillable = 0;
    let runPriced = true;

    for (const a of attributeRun(run)) {
      const rates = catalogRate(catalog, a.modelId, a.providerHint, configuredModels);
      // Live Free/Paid badges (all Free on this provider) → tokens only, no ₹.
      const billable = isUsageBillable(a, rates.provider, freeOnlyProviders);
      if (a.tokens > 0) {
        const pf = providerFlowTokens.get(rates.provider) ?? new Map<string, number>();
        pf.set(flow, (pf.get(flow) ?? 0) + a.tokens);
        providerFlowTokens.set(rates.provider, pf);
        const prevTs = providerLastUsedAt.get(rates.provider);
        if (!prevTs || run.startedAt > prevTs) providerLastUsedAt.set(rates.provider, run.startedAt);
      }
      const key = `${rates.provider}::${rates.modelId}`;
      const bucket = modelMap.get(key) ?? {
        provider: rates.provider,
        tokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        paidTokens: 0,
        freeTokens: 0,
        calls: 0,
        inRate: rates.inRate,
        outRate: rates.outRate,
        inputCostUsd: 0 as number | null,
        outputCostUsd: 0 as number | null,
        usd: 0 as number | null,
        splitEstimated: false,
      };
      bucket.tokens += a.tokens;
      bucket.inputTokens += a.inputTokens;
      bucket.outputTokens += a.outputTokens;
      bucket.calls += a.calls;
      if (billable) bucket.paidTokens += a.tokens;
      else bucket.freeTokens += a.tokens;
      if (a.splitEstimated) bucket.splitEstimated = true;
      if (!a.splitEstimated) measuredIoTokens += a.tokens;

      runIn += a.inputTokens;
      runOut += a.outputTokens;

      // Free-tier keys: count tokens, ₹0 cost.
      if (!billable) {
        modelMap.set(key, bucket);
        continue;
      }

      runBillable += a.tokens;
      const inPiece =
        rates.inRate != null && Number.isFinite(rates.inRate)
          ? (a.inputTokens / 1_000_000) * rates.inRate
          : null;
      const outPiece =
        rates.outRate != null && Number.isFinite(rates.outRate)
          ? (a.outputTokens / 1_000_000) * rates.outRate
          : null;
      const piece = estimateUsdForTokens(
        a.tokens,
        rates.inRate,
        rates.outRate,
        a.inputTokens,
        a.outputTokens,
      );

      if (piece == null || inPiece == null || outPiece == null) {
        runPriced = false;
        bucket.usd = null;
        bucket.inputCostUsd = null;
        bucket.outputCostUsd = null;
      } else if (bucket.usd != null && bucket.inputCostUsd != null && bucket.outputCostUsd != null) {
        bucket.usd += piece;
        bucket.inputCostUsd += inPiece;
        bucket.outputCostUsd += outPiece;
        runUsd += piece;
        runInCost += inPiece;
        runOutCost += outPiece;
      }
      modelMap.set(key, bucket);
    }

    totalInputTokens += runIn;
    totalOutputTokens += runOut;
    totalPaidTokens += runBillable;
    totalFreeTokens += Math.max(0, runIn + runOut - runBillable);
    billableTokens += runBillable;
    f.inputTokens += runIn;
    f.outputTokens += runOut;
    f.paidTokens += runBillable;
    d.inputTokens += runIn;
    d.outputTokens += runOut;

    // Free-key-only runs: tokens yes, ₹ no (don't leave usd at 0 → "₹0").
    if (runBillable === 0) {
      // leave flow/day cost untouched for this run
    } else if (runPriced) {
      totalUsd += runUsd;
      totalInputCostUsd += runInCost;
      totalOutputCostUsd += runOutCost;
      pricedBillableTokens += runBillable;
      d.usd += runUsd;
      if (f.usd !== null) f.usd += runUsd;
    } else {
      f.usd = null;
    }
    dayMap.set(day, d);
    flowMap.set(flow, f);
  }

  const byModel: ModelUsageBucket[] = [...modelMap.entries()]
    .map(([key, v]) => {
      const modelId = key.split("::").slice(1).join("::") || "unknown";
      const paidTokens = Math.round(v.paidTokens);
      // Free-key-only model rows: tokens only — no catalog rates / ₹ labels.
      const priced = paidTokens > 0;
      const money = moneyLabel(priced ? v.usd : null, usdInr);
      return {
        modelId,
        provider: v.provider,
        tokens: Math.round(v.tokens),
        inputTokens: Math.round(v.inputTokens),
        outputTokens: Math.round(v.outputTokens),
        paidTokens,
        freeTokens: Math.round(v.freeTokens),
        calls: v.calls,
        inputUsdPerMtok: priced ? v.inRate : null,
        outputUsdPerMtok: priced ? v.outRate : null,
        inputCostUsd: priced ? v.inputCostUsd : null,
        outputCostUsd: priced ? v.outputCostUsd : null,
        inputCostInrLabel: priced ? sideCostLabel(v.inputCostUsd, usdInr) : "—",
        outputCostInrLabel: priced ? sideCostLabel(v.outputCostUsd, usdInr) : "—",
        splitEstimated: v.splitEstimated,
        ...money,
        estimateInrLabel: priced ? money.estimateInrLabel : "—",
      };
    })
    .sort((a, b) => b.tokens - a.tokens);

  const byFlow: FlowUsageBucket[] = [...flowMap.entries()]
    .map(([flow, v]) => {
      const priced = v.paidTokens > 0;
      const money = moneyLabel(priced ? v.usd : null, usdInr);
      return {
        flow,
        label: flowLabel(flow),
        tokens: Math.round(v.tokens),
        inputTokens: Math.round(v.inputTokens),
        outputTokens: Math.round(v.outputTokens),
        runs: v.runs,
        errors: v.errors,
        ...money,
        estimateInrLabel: priced ? money.estimateInrLabel : "—",
      };
    })
    .sort((a, b) => b.tokens - a.tokens);

  const daily: DailyUsagePoint[] = [];
  const cursor = new Date(range.start);
  cursor.setHours(0, 0, 0, 0);
  const endDay = new Date(range.end);
  endDay.setHours(0, 0, 0, 0);
  while (cursor <= endDay) {
    const date = cursor.toISOString().slice(0, 10);
    const hit = dayMap.get(date);
    daily.push({
      date,
      tokens: Math.round(hit?.tokens ?? 0),
      inputTokens: Math.round(hit?.inputTokens ?? 0),
      outputTokens: Math.round(hit?.outputTokens ?? 0),
      runs: hit?.runs ?? 0,
      estimateInr: hit ? usdToInr(hit.usd, usdInr) : 0,
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  // No paid-key tokens → hide ₹ (don't show ₹0 as if priced). Empty period → ₹0.
  const totalsUsd =
    billableTokens === 0
      ? totalTokens > 0
        ? null
        : 0
      : pricedBillableTokens > 0
        ? totalUsd
        : totalTokens > 0
          ? null
          : 0;
  const totalsMoney = moneyLabel(totalsUsd, usdInr);
  const inputMoney = moneyLabel(
    billableTokens === 0
      ? totalTokens > 0
        ? null
        : 0
      : pricedBillableTokens > 0
        ? totalInputCostUsd
        : totalTokens > 0
          ? null
          : 0,
    usdInr,
  );
  const outputMoney = moneyLabel(
    billableTokens === 0
      ? totalTokens > 0
        ? null
        : 0
      : pricedBillableTokens > 0
        ? totalOutputCostUsd
        : totalTokens > 0
          ? null
          : 0,
    usdInr,
  );

  const byProvider = [...byModel.reduce((acc, m) => {
    const cur = acc.get(m.provider) ?? {
      provider: m.provider,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      paidTokens: 0,
      freeTokens: 0,
      calls: 0,
      usd: 0 as number | null,
    };
    cur.tokens += m.tokens;
    cur.inputTokens += m.inputTokens;
    cur.outputTokens += m.outputTokens;
    cur.paidTokens += m.paidTokens;
    cur.freeTokens += m.freeTokens;
    cur.calls += m.calls;
    if (m.paidTokens > 0) {
      if (m.estimateUsd == null) cur.usd = null;
      else if (cur.usd != null) cur.usd += m.estimateUsd;
    }
    acc.set(m.provider, cur);
    return acc;
  }, new Map<string, { provider: string; tokens: number; inputTokens: number; outputTokens: number; paidTokens: number; freeTokens: number; calls: number; usd: number | null }>()).values()]
    .map((p) => {
      const priced = p.paidTokens > 0;
      const money = moneyLabel(priced ? p.usd : null, usdInr);
      return {
        provider: p.provider,
        tokens: p.tokens,
        inputTokens: p.inputTokens,
        outputTokens: p.outputTokens,
        paidTokens: p.paidTokens,
        freeTokens: p.freeTokens,
        calls: p.calls,
        ...money,
        estimateInrLabel: priced ? money.estimateInrLabel : "—",
      };
    })
    .sort((a, b) => b.tokens - a.tokens);

  const metaByProvider = new Map<string, ConnectedProviderMeta>(
    (options?.connectedProviders ?? []).map((c) => [c.provider, c]),
  );
  const byProviderMap = new Map(byProvider.map((p) => [p.provider, p]));
  const seenProviders = new Set<string>();
  const connectedProviders: ProviderInventoryItem[] = [];

  const pushProviderItem = (providerId: string) => {
    if (seenProviders.has(providerId)) return;
    seenProviders.add(providerId);
    const meta = metaByProvider.get(providerId);
    const usage = byProviderMap.get(providerId);
    const used = !!usage && (usage.tokens > 0 || usage.calls > 0);
    if (!meta?.connected && !used) return;
    const flowEntries = [...(providerFlowTokens.get(providerId)?.entries() ?? [])]
      .map(([f, t]) => ({ flow: f, label: flowLabel(f), tokens: Math.round(t) }))
      .sort((a, b) => b.tokens - a.tokens);
    connectedProviders.push({
      provider: providerId,
      connected: meta?.connected ?? false,
      source: meta?.source ?? "none",
      keyCount: meta?.keyCount ?? 0,
      keyTiers: meta?.keyTiers ?? [],
      tierSummary: meta?.tierSummary ?? "none",
      configuredModel: meta?.configuredModel ?? null,
      voiceModel: meta?.voiceModel ?? null,
      hasCustomBaseUrl: meta?.hasCustomBaseUrl ?? false,
      routedTasks: meta?.routedTasks ?? [],
      used,
      tokens: usage?.tokens ?? 0,
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      paidTokens: usage?.paidTokens ?? 0,
      freeTokens: usage?.freeTokens ?? 0,
      calls: usage?.calls ?? 0,
      flows: flowEntries,
      estimateUsd: usage?.estimateUsd ?? null,
      estimateInr: usage?.estimateInr ?? null,
      estimateInrLabel: usage?.estimateInrLabel ?? "—",
      lastUsedAt: providerLastUsedAt.get(providerId) ?? null,
    });
  };

  for (const p of byProvider) pushProviderItem(p.provider);
  for (const c of options?.connectedProviders ?? []) {
    if (c.connected) pushProviderItem(c.provider);
  }

  return {
    totals: {
      tokens: totalTokens,
      inputTokens: Math.round(totalInputTokens),
      outputTokens: Math.round(totalOutputTokens),
      paidTokens: Math.round(totalPaidTokens),
      freeTokens: Math.round(totalFreeTokens),
      runs: totalRuns,
      errors: totalErrors,
      pricedTokenShare: billableTokens > 0 ? pricedBillableTokens / billableTokens : 1,
      measuredIoShare: totalTokens > 0 ? measuredIoTokens / totalTokens : 1,
      inputCostUsd: inputMoney.estimateUsd,
      outputCostUsd: outputMoney.estimateUsd,
      inputCostInrLabel: inputMoney.estimateInrLabel,
      outputCostInrLabel: outputMoney.estimateInrLabel,
      ...totalsMoney,
    },
    byProvider,
    connectedProviders,
    byModel,
    byFlow,
    daily,
    recent: runs.slice(0, 25).map((r) => {
      const attrs = attributeRun(r);
      const inputTokens = Math.round(attrs.reduce((n, a) => n + a.inputTokens, 0));
      const outputTokens = Math.round(attrs.reduce((n, a) => n + a.outputTokens, 0));
      const isBillable = (a: Attr) => {
        const rates = catalogRate(catalog, a.modelId, a.providerHint, configuredModels);
        return isUsageBillable(a, rates.provider, freeOnlyProviders);
      };
      const freeTokens = Math.round(attrs.filter((a) => !isBillable(a)).reduce((n, a) => n + a.tokens, 0));
      const paidTokens = Math.round(attrs.filter((a) => isBillable(a)).reduce((n, a) => n + a.tokens, 0));
      const splitEstimated = attrs.some((a) => a.splitEstimated);
      let costUsd: number | null = 0;
      let anyBillable = false;
      for (const a of attrs) {
        if (!isBillable(a)) continue;
        const rates = catalogRate(catalog, a.modelId, a.providerHint, configuredModels);
        anyBillable = true;
        const piece = estimateUsdForTokens(
          a.tokens,
          rates.inRate,
          rates.outRate,
          a.inputTokens,
          a.outputTokens,
        );
        if (piece == null) {
          costUsd = null;
          break;
        }
        costUsd += piece;
      }
      const money = moneyLabel(anyBillable ? costUsd : null, usdInr);
      return {
        id: r.id,
        flow: r.flow,
        label: flowLabel(r.flow),
        status: r.status,
        tokens: r.tokens ?? 0,
        inputTokens,
        outputTokens,
        paidTokens,
        freeTokens,
        splitEstimated,
        estimateInrLabel: anyBillable ? money.estimateInrLabel : "—",
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        error: r.error,
        models: [
          ...new Set(
            (Array.isArray(r.steps) ? r.steps : []).flatMap((s) => s.models ?? []),
          ),
        ],
        subjectType: r.subjectType,
        subjectId: r.subjectId,
      };
    }),
  };
}
