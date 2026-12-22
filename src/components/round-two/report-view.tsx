"use client";

import { ExpandableText, ScoreChip, ScoreGauge } from "@/components/report/report-visuals";
import { ActualQaEditor } from "@/components/round-two/actual-qa-editor";
import { EditableCombinedMarks } from "@/components/round-two/editable-combined-marks";
import { PanelVsAi } from "@/components/round-two/scorecard-panel";
import { RecommendationBadge } from "@/components/round-two/status-badge";
import { Badge } from "@/components/ui/badge";
// Ruled sections instead of boxed cards, matching the Round 1 report.
import {
  RCard as Card,
  RCardContent as CardContent,
  RCardHeader as CardHeader,
  RCardTitle as CardTitle,
} from "@/components/report/report-section";
import { scoreColor, toBullets } from "@/lib/report-data";
import { applyAiRubricOverrides, buildRubricComparison } from "@/lib/round-two/scorecard";
import type { RoundTwoReport, StyleMetrics } from "@/lib/round-two/types";
import { cn } from "@/lib/utils";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Code2,
  FileCheck2,
  GitCompare,
  HelpCircle,
  Layers,
  MessageSquareQuote,
  Mic,
  PenTool,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  ThumbsUp,
  TriangleAlert,
  Users,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
} from "recharts";

/* ------------------------------------------------------------------ */
/*  Speaking style visual comparison (also used in live panel sidebar) */
/* ------------------------------------------------------------------ */

function StyleBarRow({
  label,
  r1Val,
  r2Val,
  r1Text,
  r2Text,
  maxRef,
}: {
  label: string;
  r1Val: number | null;
  r2Val: number | null;
  r1Text: string;
  r2Text: string;
  maxRef: number;
}) {
  const ceiling = Math.max(maxRef, r1Val ?? 0, r2Val ?? 0, 0.001);
  const w1 = r1Val != null ? Math.min(100, Math.max(4, (r1Val / ceiling) * 100)) : 0;
  const w2 = r2Val != null ? Math.min(100, Math.max(4, (r2Val / ceiling) * 100)) : 0;
  return (
    <div className="space-y-1.5 border-t py-2.5 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="flex items-center gap-2 tabular-nums text-[11px] text-muted-foreground">
          <span>
            R1 <strong className="text-foreground">{r1Text}</strong>
          </span>
          <span aria-hidden>·</span>
          <span>
            R2 <strong className="text-primary">{r2Text}</strong>
          </span>
        </span>
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="w-5 shrink-0 text-[10px] font-medium text-muted-foreground">R1</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            {w1 > 0 && <div className="h-full rounded-full bg-muted-foreground/55" style={{ width: `${w1}%` }} />}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-5 shrink-0 text-[10px] font-medium text-primary">R2</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            {w2 > 0 && <div className="h-full rounded-full bg-primary" style={{ width: `${w2}%` }} />}
          </div>
        </div>
      </div>
    </div>
  );
}

export function StyleTable({ r1, r2 }: { r1: StyleMetrics | null; r2: StyleMetrics | null }) {
  const num = (m: StyleMetrics | null, k: keyof StyleMetrics): number | null => {
    const v = m?.[k];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const fmt = (v: number | null, pct = false) => {
    if (v == null) return "—";
    return pct ? `${(v * 100).toFixed(1)}%` : String(v);
  };
  return (
    <div>
      <div className="mb-2 flex items-center gap-3 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-muted-foreground/55" aria-hidden />
          Round 1
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
          Round 2
        </span>
      </div>
      <StyleBarRow
        label="Words per answer"
        r1Val={num(r1, "avgWordsPerAnswer")}
        r2Val={num(r2, "avgWordsPerAnswer")}
        r1Text={fmt(num(r1, "avgWordsPerAnswer"))}
        r2Text={fmt(num(r2, "avgWordsPerAnswer"))}
        maxRef={80}
      />
      <StyleBarRow
        label="Speaking rate (wpm)"
        r1Val={num(r1, "wordsPerMinute")}
        r2Val={num(r2, "wordsPerMinute")}
        r1Text={fmt(num(r1, "wordsPerMinute"))}
        r2Text={fmt(num(r2, "wordsPerMinute"))}
        maxRef={180}
      />
      <StyleBarRow
        label="Filler words"
        r1Val={num(r1, "fillerRatio")}
        r2Val={num(r2, "fillerRatio")}
        r1Text={fmt(num(r1, "fillerRatio"), true)}
        r2Text={fmt(num(r2, "fillerRatio"), true)}
        maxRef={0.15}
      />
      <StyleBarRow
        label="Vocabulary variety"
        r1Val={num(r1, "lexicalDiversity")}
        r2Val={num(r2, "lexicalDiversity")}
        r1Text={fmt(num(r1, "lexicalDiversity"))}
        r2Text={fmt(num(r2, "lexicalDiversity"))}
        maxRef={1}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const avg = (n: number | null | undefined) => (n == null ? "—" : n.toFixed(1));

const CONSISTENCY_META: Record<
  RoundTwoReport["round1Comparison"]["consistency"],
  { label: string; cls: string; Icon: typeof CheckCircle2 }
> = {
  consistent: {
    label: "Consistent",
    cls: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  mixed: {
    label: "Mixed",
    cls: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  inconsistent: {
    label: "Inconsistent",
    cls: "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300",
    Icon: XCircle,
  },
  unknown: {
    label: "Unknown",
    cls: "border-border bg-muted/40 text-muted-foreground",
    Icon: HelpCircle,
  },
};

function sentimentTone(val: string) {
  if (val === "positive" || val === "confident") {
    return "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/25 dark:text-emerald-200";
  }
  if (val === "negative" || val === "hesitant") {
    return "border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900 dark:bg-amber-950/25 dark:text-amber-200";
  }
  return "border-border bg-muted/30 text-foreground";
}

function BreakdownPill({ label, value }: { label: string; value: number | null | undefined }) {
  const color = value != null ? scoreColor(value) : undefined;
  return (
    <div className="flex min-w-[130px] flex-1 flex-col gap-1 rounded-lg border bg-background/80 px-3 py-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <strong className="font-semibold tabular-nums" style={color ? { color } : undefined}>
          {avg(value)}
        </strong>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        {value != null && (
          <div
            className="h-full rounded-full"
            style={{ width: `${Math.min(100, Math.max(0, value * 10))}%`, backgroundColor: color }}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Round 2 Report View                                           */
/* ------------------------------------------------------------------ */

export function RoundTwoReportView({
  report,
  roundTwoId,
  canEditMarks = false,
  myScores,
  myName,
  mySubmitted,
}: {
  report: RoundTwoReport;
  /** When set with canEditMarks, AI + interviewer marks are editable. */
  roundTwoId?: string;
  canEditMarks?: boolean;
  myScores?: Record<string, number>;
  myName?: string;
  mySubmitted?: boolean;
}) {
  const b = report.scoreBreakdown;
  const notes = report.basis?.notes ?? [];
  const summaryBullets = useMemo(() => toBullets(report.summary, 4), [report.summary]);

  const [openQuestions, setOpenQuestions] = useState<Record<number, boolean>>({ 0: true });
  const [editingQa, setEditingQa] = useState(false);
  const [showPlanned, setShowPlanned] = useState(false);
  const allOpen = report.questions.length > 0 && report.questions.every((_, i) => openQuestions[i]);
  const toggleQuestion = (idx: number) =>
    setOpenQuestions((prev) => ({ ...prev, [idx]: !prev[idx] }));
  const toggleAllQuestions = () => {
    if (allOpen) {
      setOpenQuestions({});
    } else {
      setOpenQuestions(Object.fromEntries(report.questions.map((_, i) => [i, true])));
    }
  };

  const hasPanelRubric =
    report.panel.some((p) => p.scores && Object.keys(p.scores).length > 0) || !!report.liveRubric;

  const rubricChartData = useMemo(() => {
    if (!hasPanelRubric) return [];
    const rows = buildRubricComparison(
      report.panel.map((p) => ({ name: p.name, scores: p.scores, criterionNotes: p.criterionNotes })),
      applyAiRubricOverrides(report.liveRubric ?? null, report.aiRubricOverrides),
    );
    return rows.map((r) => ({
      criterion: r.criterion.length > 15 ? `${r.criterion.slice(0, 14)}…` : r.criterion,
      panel: r.panelAvg ?? 0,
      ai: r.ai?.score ?? 0,
      hasAny: r.panelAvg != null || r.ai?.score != null,
    }));
  }, [hasPanelRubric, report.panel, report.liveRubric]);

  const showRubricRadar = rubricChartData.filter((d) => d.hasAny).length >= 3;
  const showSkillsRadar = (report.criteriaEvaluations?.length ?? 0) >= 3;
  const consistency = CONSISTENCY_META[report.round1Comparison.consistency] ?? CONSISTENCY_META.unknown;
  const ConsistencyIcon = consistency.Icon;
  const confidencePct = Math.round(Math.min(100, Math.max(0, report.confidence * 100)));

  return (
    <div className="space-y-4">
      {notes.length > 0 && !report.insufficientEvidence && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
          <div className="space-y-1">
            {notes.map((n, i) => (
              <p key={i}>{n}</p>
            ))}
          </div>
        </div>
      )}

      {/* Hero: Overall gauge, recommendation, confidence meter & executive summary */}
      <Card className="border-t-0 pt-0">
        <div className="space-y-4">
          <CardContent className="flex flex-col gap-6 md:flex-row md:items-center">
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                {report.insufficientEvidence ? (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                    Not enough data to score
                  </div>
                ) : (
                  <>
                    <RecommendationBadge value={report.recommendation} />
                    <div className="flex items-center gap-2 rounded-full border bg-background/80 px-2.5 py-1 text-xs">
                      <span className="text-muted-foreground">Confidence</span>
                      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${confidencePct}%` }} />
                      </div>
                      <span className="font-semibold tabular-nums">{confidencePct}%</span>
                    </div>
                  </>
                )}
              </div>

              {summaryBullets.length > 1 ? (
                <ul className="space-y-1.5">
                  {summaryBullets.map((item, i) => (
                    <li key={i} className="flex gap-2 text-sm leading-relaxed">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <ExpandableText text={report.summary} className="text-sm leading-relaxed" />
              )}
            </div>

            {!report.insufficientEvidence && (
              <div className="flex shrink-0 flex-col items-center gap-1.5">
                <ScoreGauge score={Number(report.overallScore.toFixed(1))} size={140} />
                <span className="text-xs font-medium text-muted-foreground">Overall score</span>
              </div>
            )}
          </CardContent>

          {b && (b.questions != null || b.criteria != null || b.coding != null) && (
            <div className="border-t pt-4">
              <div className="flex flex-wrap gap-3">
                <BreakdownPill label="Questions avg" value={b.questions} />
                <BreakdownPill label="Skills avg" value={b.criteria} />
                <BreakdownPill label="Coding avg" value={b.coding} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Panel scorecards weigh heavily in the overall score.
              </p>
            </div>
          )}
        </div>
      </Card>

      {/* Panel rubric (1-5) with Panel vs AI — editable when roundTwoId + canEditMarks */}
      {(hasPanelRubric || (canEditMarks && roundTwoId)) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers className="h-4 w-4 text-primary" aria-hidden />
              Marks · AI vs interviewer · 1–5
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {canEditMarks
                ? "Edit AI or your marks below. Combined uses a 50/50 weight (easy to change in code)."
                : `Each panelist’s marks beside the last live AI suggestion${
                    report.liveRubric?.at
                      ? ` (${new Date(report.liveRubric.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })})`
                      : ""
                  }.`}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {showRubricRadar && !canEditMarks && (
              <div className="h-64 w-full rounded-lg border bg-muted/20 p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={rubricChartData} outerRadius="70%">
                    <PolarGrid stroke="hsl(var(--border))" />
                    <PolarAngleAxis dataKey="criterion" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                    <PolarRadiusAxis domain={[0, 5]} tickCount={6} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                    <Radar
                      name="Panel avg"
                      dataKey="panel"
                      stroke="hsl(var(--primary))"
                      fill="hsl(var(--primary))"
                      fillOpacity={0.28}
                    />
                    <Radar
                      name="AI live"
                      dataKey="ai"
                      stroke="hsl(var(--muted-foreground))"
                      fill="hsl(var(--muted-foreground))"
                      fillOpacity={0.12}
                      strokeDasharray="4 4"
                    />
                    <Legend wrapperStyle={{ fontSize: "12px" }} />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            )}
            {canEditMarks && roundTwoId ? (
              <EditableCombinedMarks
                roundTwoId={roundTwoId}
                cards={report.panel.map((p) => ({ name: p.name, scores: p.scores, criterionNotes: p.criterionNotes }))}
                ai={report.liveRubric ?? null}
                aiOverrides={report.aiRubricOverrides}
                myScores={myScores}
                myName={myName}
                mySubmitted={mySubmitted}
                canEdit
              />
            ) : (
              <PanelVsAi
                cards={report.panel.map((p) => ({ name: p.name, scores: p.scores, criterionNotes: p.criterionNotes }))}
                ai={report.liveRubric ?? null}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* Job Skills (1-10) — Radar + color-coded bars like Round 1 */}
      {!!report.criteriaEvaluations?.length && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Target className="h-4 w-4 text-primary" aria-hidden />
              Job Skills · 1–10
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Scored by the final AI report against this role&apos;s assessment criteria.
            </p>
          </CardHeader>
          <CardContent className={cn("grid gap-6", showSkillsRadar && "lg:grid-cols-2 lg:items-center")}>
            {showSkillsRadar && (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart
                    data={report.criteriaEvaluations.map((c) => ({
                      name: c.name.length > 18 ? `${c.name.slice(0, 17)}…` : c.name,
                      score: c.score,
                    }))}
                    outerRadius="72%"
                  >
                    <PolarGrid stroke="hsl(var(--border))" />
                    <PolarAngleAxis dataKey="name" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                    <PolarRadiusAxis domain={[0, 10]} tick={false} axisLine={false} />
                    <Radar
                      dataKey="score"
                      stroke="hsl(var(--primary))"
                      fill="hsl(var(--primary))"
                      fillOpacity={0.25}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            )}
            <div className="space-y-4">
              {report.criteriaEvaluations.map((c) => {
                const color = scoreColor(c.score);
                return (
                  <div key={c.name} className="space-y-1.5 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium">{c.name}</span>
                      <span className="font-semibold tabular-nums" style={{ color }}>
                        {c.score.toFixed(1)}/10
                      </span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Math.max(0, c.score * 10))}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                    {c.reasoning && <ExpandableText text={c.reasoning} className="text-xs text-muted-foreground" lines={2} />}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Strengths & Concerns — tinted cards with semantic icons like Round 1 */}
      {(report.strengths.length > 0 || report.concerns.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ThumbsUp className="h-4 w-4 text-green-600" aria-hidden />
                Strengths
                <Badge variant="secondary" className="ml-auto font-normal tabular-nums">
                  {report.strengths.length}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {report.strengths.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing notable.</p>
              ) : (
                report.strengths.map((s, i) => (
                  <div key={i} className="flex gap-2.5 rounded-lg bg-green-50 p-2.5 text-sm dark:bg-green-950/20">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden />
                    <ExpandableText text={s} lines={2} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <TriangleAlert className="h-4 w-4 text-amber-600" aria-hidden />
                Concerns
                <Badge variant="secondary" className="ml-auto font-normal tabular-nums">
                  {report.concerns.length}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {report.concerns.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing notable.</p>
              ) : (
                report.concerns.map((s, i) => (
                  <div key={i} className="flex gap-2.5 rounded-lg bg-amber-50 p-2.5 text-sm dark:bg-amber-950/20">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                    <ExpandableText text={s} lines={2} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Question by question — actual Q&A tracking, planned-vs-actual, and human review */}
      {(report.questions.length > 0 || (report.plannedQuestionTracking?.length ?? 0) > 0) && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <HelpCircle className="h-4 w-4 text-primary" aria-hidden />
                Actual Questions &amp; Answers
                <Badge variant="secondary" className="font-normal tabular-nums">
                  {report.questions.filter((q) => !q.excluded).length}
                </Badge>
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {report.qaOverview && (
                  <span className="rounded-full border bg-muted/40 px-2.5 py-0.5 text-muted-foreground tabular-nums">
                    {report.qaOverview.answered} answered · {report.qaOverview.partial} partial · {report.qaOverview.unanswered} unanswered
                  </span>
                )}
                {report.evidenceCheck && report.evidenceCheck.verified + report.evidenceCheck.unverified > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2.5 py-0.5 text-muted-foreground tabular-nums">
                    <FileCheck2 className="h-3 w-3 text-primary" aria-hidden />
                    {report.evidenceCheck.verified} of {report.evidenceCheck.verified + report.evidenceCheck.unverified} quotes found in the transcript
                  </span>
                )}
                {!!report.plannedQuestionTracking?.length && (
                  <button
                    type="button"
                    onClick={() => setShowPlanned((v) => !v)}
                    className="rounded-sm font-medium text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {showPlanned ? "Hide planned" : `Planned (${report.qaOverview?.plannedAsked ?? 0}/${report.plannedQuestionTracking.length} asked)`}
                  </button>
                )}
                {roundTwoId && canEditMarks && !editingQa && (
                  <button
                    type="button"
                    onClick={() => setEditingQa(true)}
                    className="rounded-sm font-medium text-primary hover:underline"
                  >
                    Edit Q&amp;A
                  </button>
                )}
                {report.questions.length > 1 && !editingQa && (
                  <button
                    type="button"
                    onClick={toggleAllQuestions}
                    className="rounded-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {allOpen ? "Collapse all" : "Expand all"}
                  </button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {showPlanned && report.plannedQuestionTracking && (
              <div className="rounded-lg border bg-muted/20 p-3">
                <div className="mb-2 text-xs font-semibold">Planned question tracking (unasked questions never affect scores)</div>
                <div className="space-y-1.5">
                  {report.plannedQuestionTracking.map((p) => (
                    <div key={p.planId} className="flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 flex-1 text-muted-foreground">{p.text}</span>
                      <Badge
                        variant={p.status === "not_asked" ? "outline" : "secondary"}
                        className="shrink-0 capitalize"
                      >
                        {p.status.replace("_", " ")}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {editingQa && roundTwoId ? (
              <ActualQaEditor
                roundTwoId={roundTwoId}
                initial={report.questions}
                onDone={() => setEditingQa(false)}
              />
            ) : (
            <div className="space-y-2">
            {report.questions.filter((q) => !q.excluded).map((q, i) => {
              const isOpen = !!openQuestions[i];
              return (
                <div key={q.id || i} className="overflow-hidden rounded-lg border">
                  <button
                    type="button"
                    onClick={() => toggleQuestion(i)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="min-w-0 flex-1 text-sm font-medium">
                      <span className="mr-1.5 text-muted-foreground tabular-nums">Q{i + 1}.</span>
                      {q.question}
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-muted-foreground">
                        {q.askedBy && <span>Asked by: {q.askedBy}</span>}
                        {q.questionType && (
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px] capitalize">
                            {q.questionType.replace("_", "-")}
                          </Badge>
                        )}
                        {q.source && (
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                            {q.source === "generated" ? "AI generated" : "Unplanned"}
                          </Badge>
                        )}
                        {q.answerStatus && (
                          <Badge
                            variant={q.answerStatus === "unanswered" ? "destructive" : "outline"}
                            className="px-1.5 py-0 text-[10px] capitalize"
                          >
                            {q.answerStatus}
                          </Badge>
                        )}
                        {q.confidence && <span>Confidence: {q.confidence}</span>}
                        {q.speakerUncertain && <span className="text-amber-600">Speaker uncertain</span>}
                      </span>
                    </span>
                    <ScoreChip score={Number(q.score.toFixed(1))} />
                    <ChevronDown
                      className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", isOpen && "rotate-180")}
                      aria-hidden
                    />
                  </button>
                  {isOpen && (
                    <div className="space-y-3 border-t bg-muted/20 px-4 py-3">
                      {q.candidateAnswer && (
                        <div className="rounded-md border bg-background p-2.5 text-xs">
                          <div className="mb-1 font-semibold text-foreground/80">Candidate answer</div>
                          <p className="whitespace-pre-wrap text-muted-foreground">{q.candidateAnswer}</p>
                        </div>
                      )}
                      <p className="text-sm leading-relaxed text-muted-foreground">{q.answerSummary}</p>
                      {(q.highlights?.length || q.improvements?.length) ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {!!q.highlights?.length && (
                            <ul className="space-y-1">
                              {q.highlights.map((h, j) => (
                                <li key={j} className="flex gap-1.5 text-xs">
                                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" aria-hidden />
                                  <span>{h}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {!!q.improvements?.length && (
                            <ul className="space-y-1">
                              {q.improvements.map((h, j) => (
                                <li key={j} className="flex gap-1.5 text-xs">
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                                  <span>{h}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : null}
                      {q.evidence && (
                        <div className="flex gap-2 rounded-md border bg-background p-2.5 text-xs italic text-muted-foreground">
                          <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 not-italic text-primary" aria-hidden />
                          <span>
                            &ldquo;{q.evidence}&rdquo;
                            {q.evidenceVerified === false && (
                              <span className="ml-1.5 not-italic text-amber-600">(not found in transcript)</span>
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Coding (shared editor) */}
      {!!report.codeEvaluations?.length && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Code2 className="h-4 w-4 text-primary" aria-hidden />
              Coding (shared editor)
              <Badge variant="secondary" className="font-normal tabular-nums">
                {report.codeEvaluations.length}
              </Badge>
              {b?.coding != null && (
                <span className="ml-auto text-sm font-semibold tabular-nums" style={{ color: scoreColor(b.coding) }}>
                  avg {b.coding.toFixed(1)}/10
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {report.codeEvaluations.map((c) => (
              <div key={c.snippetId} className="space-y-2 rounded-lg border p-3.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.snippetLabel}</span>
                  <Badge variant="outline" className="font-normal">
                    {c.language}
                  </Badge>
                  {c.submitted === false ? (
                    <Badge variant="outline" className="border-amber-500/40 text-xs font-normal text-amber-700 dark:text-amber-400">
                      Not submitted
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="gap-1 border-emerald-500/40 text-xs font-normal text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" aria-hidden />
                      Submitted
                    </Badge>
                  )}
                  <span className="ml-auto">
                    <ScoreChip score={c.score} />
                  </span>
                </div>
                {c.question && <p className="text-xs text-muted-foreground">{c.question}</p>}
                {c.evaluation && <ExpandableText text={c.evaluation} className="text-sm" lines={3} />}
                {c.whatWentWrong.length > 0 && (
                  <ul className="space-y-1 pt-0.5 text-xs text-muted-foreground">
                    {c.whatWentWrong.map((w, i) => (
                      <li key={i} className="flex gap-1.5">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                        <span>{w}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {c.expectedApproach && (
                  <p className="rounded-md bg-muted/40 p-2 text-xs">
                    <span className="font-semibold">Expected approach:</span> {c.expectedApproach}
                  </p>
                )}
                {c.referenceCode && (
                  <details className="text-xs">
                    <summary className="cursor-pointer font-medium text-primary hover:underline">Reference solution</summary>
                    <pre className="mt-1.5 overflow-auto rounded-md border bg-muted p-2.5 font-mono text-xs">{c.referenceCode}</pre>
                  </details>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Whiteboard */}
      {!!report.whiteboardEvaluations?.length && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <PenTool className="h-4 w-4 text-primary" aria-hidden />
              Whiteboard
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {report.whiteboardEvaluations.map((w) => (
              <div key={w.taskId} className="space-y-1.5 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">{w.label}</span>
                  {w.score != null ? (
                    <ScoreChip score={w.score} />
                  ) : (
                    <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
                      not scored
                    </Badge>
                  )}
                </div>
                {w.score != null && (
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(0, w.score * 10))}%`,
                        backgroundColor: scoreColor(w.score),
                      }}
                    />
                  </div>
                )}
                <p className="text-xs text-muted-foreground">{w.observation}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Insights: themes, sentiment & tone cards, key insights, verified quotes */}
      {(!!report.themes?.length ||
        !!report.keyInsights?.length ||
        !!report.notableQuotes?.length ||
        report.sentiment ||
        report.toneAnalysis) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden />
              Insights
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {!!report.themes?.length && (
              <div className="flex flex-wrap gap-1.5">
                {report.themes.map((t) => (
                  <Badge key={t} variant="secondary" className="font-normal">
                    {t}
                  </Badge>
                ))}
              </div>
            )}

            {(report.sentiment || report.toneAnalysis) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {report.sentiment && (
                  <div className={cn("rounded-lg border p-3 text-xs", sentimentTone(report.sentiment.overall))}>
                    <div className="mb-1 flex items-center gap-1.5 font-semibold">
                      <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Sentiment: {report.sentiment.overall}
                    </div>
                    <p className="opacity-90">{report.sentiment.details}</p>
                  </div>
                )}
                {report.toneAnalysis && (
                  <div className={cn("rounded-lg border p-3 text-xs", sentimentTone(report.toneAnalysis.overall))}>
                    <div className="mb-1 flex items-center gap-1.5 font-semibold">
                      <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Tone: {report.toneAnalysis.overall}
                    </div>
                    <p className="opacity-90">{report.toneAnalysis.details}</p>
                  </div>
                )}
              </div>
            )}

            {!!report.keyInsights?.length && (
              <ul className="space-y-1.5">
                {report.keyInsights.map((k, i) => (
                  <li key={i} className="flex gap-2 text-sm leading-relaxed">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    <span>{k}</span>
                  </li>
                ))}
              </ul>
            )}

            {!!report.notableQuotes?.length && (
              <div className="space-y-2">
                {report.notableQuotes.map((q, i) => (
                  <div key={i} className="flex gap-2 rounded-lg border bg-muted/25 p-3 text-xs italic text-muted-foreground">
                    <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 not-italic text-primary" aria-hidden />
                    <span>&ldquo;{q}&rdquo;</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Round 1 vs Round 2 comparison + Speaking style visual bars */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
              <span className="flex items-center gap-2">
                <GitCompare className="h-4 w-4 text-primary" aria-hidden />
                Round 1 vs round 2
              </span>
              <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium", consistency.cls)}>
                <ConsistencyIcon className="h-3.5 w-3.5" aria-hidden />
                {consistency.label}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {report.round1Comparison.notes.length === 0 && report.round1Comparison.contradictions.length === 0 ? (
              <p className="text-xs text-muted-foreground">No major shifts noted between rounds.</p>
            ) : (
              <>
                {report.round1Comparison.notes.map((n, i) => (
                  <p key={i} className="leading-relaxed">
                    {n}
                  </p>
                ))}
                {report.round1Comparison.contradictions.map((c, i) => (
                  <div key={i} className="grid gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs sm:grid-cols-2">
                    <div className="space-y-0.5">
                      <span className="font-semibold text-muted-foreground">Round 1</span>
                      <p>{c.round1}</p>
                    </div>
                    <div className="space-y-0.5">
                      <span className="font-semibold text-amber-700 dark:text-amber-400">Round 2</span>
                      <p>{c.round2}</p>
                    </div>
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Mic className="h-4 w-4 text-primary" aria-hidden />
              Speaking style (signals only)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <StyleTable r1={report.style.round1} r2={report.style.round2} />
            {report.style.notes.length > 0 && (
              <div className="space-y-1 border-t pt-2.5">
                {report.style.notes.map((n, i) => (
                  <p key={i} className="text-xs text-muted-foreground">
                    {n}
                  </p>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Panel summary */}
      {report.panel.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" aria-hidden />
              Panel
              <Badge variant="secondary" className="font-normal tabular-nums">
                {report.panel.length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {report.panel.map((p, i) => (
              <div key={i} className="space-y-2 rounded-lg border bg-muted/15 p-3.5 text-sm">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                    {p.name.charAt(0).toUpperCase()}
                  </div>
                  <span className="font-medium">{p.name}</span>
                  <RecommendationBadge value={p.recommendation} />
                  {p.overallRating ? (
                    <span className="ml-auto inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                      <span className="flex items-center gap-0.5" aria-hidden>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={cn(
                              "h-3.5 w-3.5",
                              n <= (p.overallRating ?? 0)
                                ? "fill-amber-400 text-amber-400"
                                : "text-muted-foreground/30",
                            )}
                          />
                        ))}
                      </span>
                      <span>{p.overallRating}/5</span>
                    </span>
                  ) : null}
                </div>
                {(p.strengths || p.concerns) && (
                  <div className="grid gap-2 text-xs sm:grid-cols-2">
                    {p.strengths && (
                      <div className="rounded-md bg-green-50/70 p-2 dark:bg-green-950/20">
                        <span className="font-semibold text-green-800 dark:text-green-300">Strengths:</span>{" "}
                        <span>{p.strengths}</span>
                      </div>
                    )}
                    {p.concerns && (
                      <div className="rounded-md bg-amber-50/70 p-2 dark:bg-amber-950/20">
                        <span className="font-semibold text-amber-800 dark:text-amber-300">Concerns:</span>{" "}
                        <span>{p.concerns}</span>
                      </div>
                    )}
                  </div>
                )}
                {p.comments && <p className="text-xs leading-relaxed text-muted-foreground">{p.comments}</p>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Integrity and evidence basis */}
      {!!report.integrity?.notes.length && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {report.integrity.snapshotCount > 0 ? (
                <ShieldCheck className="h-4 w-4 text-green-600" aria-hidden />
              ) : (
                <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden />
              )}
              Integrity and evidence
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {report.basis && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border bg-muted/20 px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Transcript lines</p>
                  <p className="text-base font-bold tabular-nums">{report.basis.transcriptLines}</p>
                </div>
                <div className="rounded-lg border bg-muted/20 px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Candidate words</p>
                  <p className="text-base font-bold tabular-nums">{report.basis.candidateWords}</p>
                </div>
                <div className="rounded-lg border bg-muted/20 px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Tasks submitted</p>
                  <p className="text-base font-bold tabular-nums">
                    {report.basis.tasksSubmitted} / {report.basis.tasksGiven}
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/20 px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Snapshots</p>
                  <p className="text-base font-bold tabular-nums">{report.integrity.snapshotCount}</p>
                </div>
              </div>
            )}
            <ul className="space-y-1.5 text-xs">
              {report.integrity.notes.map((n, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden />
                  <span>{n}</span>
                </li>
              ))}
            </ul>
            {report.basis && (
              <p className="border-t pt-2 text-xs text-muted-foreground">
                Built from the{" "}
                {report.basis.transcript === "none"
                  ? "tasks and panel input (no transcript)"
                  : `${report.basis.transcript} transcript`}
                : {report.basis.transcriptLines} lines, {report.basis.candidateWords} candidate words,{" "}
                {report.basis.tasksSubmitted} of {report.basis.tasksGiven} task(s) submitted.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
