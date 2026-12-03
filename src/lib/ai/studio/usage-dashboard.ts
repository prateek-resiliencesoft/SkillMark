import { analyzeOrgAiConnections, loadOrgAiProvidersRaw } from "@/lib/ai/credentials";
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
  const startIso = range.start.toISOString();
  const endIso = range.end.toISOString();
  const [{ usdInr, asOf }, catalog, runsRes, orphanRes, orgCreds] = await Promise.all([
    loadUsdInr(),
    loadCatalogRows(),
    supabaseAdmin
      .from("ai_runs")
      .select(
        'id, flow, status, tokens, steps, "startedAt", "endedAt", error, "subjectType", "subjectId", "traceId"',
      )
      .eq("organizationId", organizationId)
      .gte("startedAt", startIso)
      .lte("startedAt", endIso)
      .order("startedAt", { ascending: false })
      .limit(2500),
    // Recover historical round1-summary / session runs saved before organizationId was propagated.
    supabaseAdmin
      .from("ai_runs")
      .select(
        'id, flow, status, tokens, steps, "startedAt", "endedAt", error, "subjectType", "subjectId", "traceId"',
      )
      .is("organizationId", null)
      .eq("subjectType", "session")
      .gte("startedAt", startIso)
      .lte("startedAt", endIso)
      .order("startedAt", { ascending: false })
      .limit(500),
    loadOrgAiProvidersRaw(supabaseAdmin, organizationId),
  ]);

  let raw = runsRes.error ? [] : (runsRes.data ?? []);
  const orphanRows = orphanRes.error ? [] : (orphanRes.data ?? []);
  if (orphanRows.length > 0) {
    const sessionIds = Array.from(
      new Set(orphanRows.map((r) => r.subjectId as string | null).filter((id): id is string => !!id)),
    );
    if (sessionIds.length > 0) {
      const { data: orgProjects } = await supabaseAdmin
        .from("projects")
        .select("id")
        .eq("organizationId", organizationId);
      const projectIds = (orgProjects ?? []).map((p) => p.id as string);
      if (projectIds.length > 0) {
        const { data: orgInterviews } = await supabaseAdmin
          .from("interviews")
          .select("id")
          .in("projectId", projectIds);
        const interviewIds = new Set((orgInterviews ?? []).map((iv) => iv.id as string));
        if (interviewIds.size > 0) {
          const { data: sessions } = await supabaseAdmin
            .from("sessions")
            .select('id, "interviewId"')
            .in("id", sessionIds);
          const ownedSessionIds = new Set(
            (sessions ?? [])
              .filter((s) => interviewIds.has(String((s as { interviewId?: string }).interviewId ?? "")))
              .map((s) => s.id as string),
          );
          const matchedOrphans = orphanRows.filter((r) => r.subjectId && ownedSessionIds.has(r.subjectId as string));
          if (matchedOrphans.length > 0) {
            const seenIds = new Set(raw.map((r) => r.id as string));
            raw = [...raw, ...matchedOrphans.filter((r) => !seenIds.has(r.id as string))].sort((a, b) =>
              String(b.startedAt).localeCompare(String(a.startedAt)),
            );
            const backfillIds = matchedOrphans.map((r) => r.id as string);
            void supabaseAdmin
              .from("ai_runs")
              .update({ organizationId })
              .in("id", backfillIds)
              .is("organizationId", null);
          }
        }
      }
    }
  }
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
  const { freeOnlyProviders, connectedProviders, configuredModelProviders } = analyzeOrgAiConnections(orgCreds);
  const aggregated = aggregateAiUsage(runs, catalog, usdInr, range, freeOnlyProviders, {
    configuredModelProviders,
    connectedProviders,
  });
  return {
    period,
    range: { start: range.start.toISOString(), end: range.end.toISOString() },
    usdInr,
    pricesAsOf: asOf,
    freeOnlyProviders: [...freeOnlyProviders],
    estimateNote:
      "₹ from Settings → AI Free/Paid badges across connected & active providers. Free → tokens only (no ₹). Paid → tokens + ₹. Env/platform keys count as paid when used.",
    ...aggregated,
    runsInWindow: runs.length,
    traceById,
  };
}
