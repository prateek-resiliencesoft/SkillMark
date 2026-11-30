import { freeOnlyProvidersFromRaw, loadOrgAiProvidersRaw } from "@/lib/ai/credentials";
import type { ReasoningStep } from "@/lib/ai/graph/types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { loadCatalogRows, loadUsdInr } from "./catalog";
import {
  aggregateAiUsage,
  resolveUsageRange,
  type AiRunRow,
  type UsagePeriod,
} from "./usage-aggregate";

/** Shared AI usage snapshot for Settings UI + MCP. */
export async function fetchOrgAiUsage(organizationId: string, period: UsagePeriod = "last30") {
  const range = resolveUsageRange(period);
  const [{ usdInr, asOf }, catalog, runsRes, orgCreds] = await Promise.all([
    loadUsdInr(),
    loadCatalogRows(),
    supabaseAdmin
      .from("ai_runs")
      .select(
        'id, flow, status, tokens, steps, "startedAt", "endedAt", error, "subjectType", "subjectId", "traceId"',
      )
      .eq("organizationId", organizationId)
      .gte("startedAt", range.start.toISOString())
      .lte("startedAt", range.end.toISOString())
      .order("startedAt", { ascending: false })
      .limit(2500),
    loadOrgAiProvidersRaw(supabaseAdmin, organizationId),
  ]);
  const raw = runsRes.error ? [] : (runsRes.data ?? []);
  const traceById = new Map(
    raw.map((r) => [r.id as string, (r.traceId as string | null) ?? null] as const),
  );
  const runs: AiRunRow[] = raw.map((r) => ({
    id: r.id as string,
    flow: (r.flow as string) ?? "unknown",
    status: (r.status as string) ?? "done",
    tokens: Number(r.tokens) || 0,
    steps: (r.steps as ReasoningStep[] | null) ?? null,
    startedAt: r.startedAt as string,
    endedAt: (r.endedAt as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    subjectType: (r.subjectType as string | null) ?? null,
    subjectId: (r.subjectId as string | null) ?? null,
  }));
  const freeOnlyProviders = freeOnlyProvidersFromRaw(orgCreds);
  const aggregated = aggregateAiUsage(runs, catalog, usdInr, range, freeOnlyProviders);
  return {
    period,
    range: { start: range.start.toISOString(), end: range.end.toISOString() },
    usdInr,
    pricesAsOf: asOf,
    freeOnlyProviders: [...freeOnlyProviders],
    estimateNote:
      "₹ from Settings → AI Free/Paid badges. Provider with all Free keys → tokens only (no ₹). Paid keys → tokens + ₹. Mixed free+paid on one provider → per-run key tier. Env/platform keys count as paid when used.",
    ...aggregated,
    runsInWindow: runs.length,
    traceById,
  };
}
