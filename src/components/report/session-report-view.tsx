"use client";

import { ExpandableText, RecommendationBadge, ScoreBar, ScoreChip, ScoreGauge, StatTile } from "@/components/report/report-visuals";
import { ReportSection } from "@/components/report/report-section";
import { SessionDeviceCard } from "@/components/session/session-device-card";
import { SessionErrorLogButton } from "@/components/session/session-error-log";
import { ScoreDistributionChips } from "@/components/session/score-with-breakdown";
import { Badge } from "@/components/ui/badge";
import type { ReportData } from "@/lib/report-data";
import { scoreColor, toBullets } from "@/lib/report-data";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock,
  HelpCircle,
  MessageSquareQuote,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
} from "recharts";

/** "IN_PROGRESS" -> "In progress". */
function statusText(status: string): string {
  const t = status.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Report header: who, the verdict, the overall score and the facts of the session. */
export function ReportHero({ data }: { data: ReportData }) {
  const strikeTone = data.disqualified ? "danger" : data.integrityStrikes > 0 ? "warn" : "default";
  const distribution = useMemo(
    () => ({
      overall: data.overallScore,
      source: data.scoreDistribution.source,
      questions: { avg: data.scoreDistribution.questions, items: data.questions.filter((q): q is typeof q & { score: number } => q.score !== null && !q.excludeFromScore).map((q) => ({ label: `Q${q.index}. ${q.question}`, score: q.score })) },
      criteria: { avg: data.scoreDistribution.skills, items: data.criteria.map((c) => ({ label: c.name, score: c.score })) },
      coding: { avg: data.scoreDistribution.coding, items: data.coding.map((c) => ({ label: c.label, score: c.score })) },
    }),
    [data],
  );
  const sourceNote =
    data.scoreDistribution.source === "questions"
      ? "Overall is the average of technical question scores"
      : data.scoreDistribution.source === "criteria"
        ? "Overall is the average of skill scores"
        : null;
  const date = (v: string | null | undefined, withTime = false) =>
    v
      ? new Date(v).toLocaleString(undefined, {
          day: "numeric",
          month: "short",
          year: "numeric",
          ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
        })
      : "—";
  return (
    <header className="space-y-5">
      <div className="flex flex-wrap items-start gap-x-10 gap-y-5">
        <div className="flex min-w-0 flex-1 basis-80 items-start gap-4">
          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border bg-muted">
            {data.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.avatarUrl} alt={data.participantName} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xl font-semibold text-muted-foreground">
                {data.participantName.charAt(0).toUpperCase()}
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <h1 className="truncate text-2xl font-semibold">{data.participantName}</h1>
            <p className="truncate text-sm text-muted-foreground">{data.title}</p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {data.recommendation && <RecommendationBadge value={data.recommendation} />}
              {data.status && <Badge variant={data.status === "COMPLETED" ? "default" : "secondary"}>{statusText(data.status)}</Badge>}
              {data.language && data.language !== "English" && <Badge variant="outline">Language: {data.language}</Badge>}
            </div>
            {data.objective && <ExpandableText text={`Objective: ${data.objective}`} lines={1} className="text-xs text-muted-foreground" />}
          </div>
        </div>
        {data.overallScore !== null && (
          <div className="space-y-2">
            <ScoreGauge score={Number(data.overallScore.toFixed(1))} />
            <p className="text-xs text-muted-foreground">Overall score</p>
            <ScoreDistributionChips breakdown={distribution} />
            {sourceNote && <p className="max-w-[14rem] text-xs text-muted-foreground">{sourceNote}</p>}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-y py-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile icon={<Clock />} label="Duration" value={data.durationMinutes != null ? `${Math.round(data.durationMinutes)} min` : "—"} />
        <StatTile icon={<HelpCircle />} label="Questions answered" value={data.questionsAnswered} />
        <StatTile
          icon={data.integrityStrikes ? <ShieldAlert /> : <ShieldCheck />}
          label="Integrity strikes"
          tone={strikeTone}
          value={
            <>
              {data.integrityStrikes}
              <span className="text-sm font-normal text-muted-foreground"> of {data.maxStrikes}</span>
            </>
          }
        />
        <StatTile icon={<CalendarDays />} label="Date" value={<span className="text-base">{date(data.createdAt)}</span>} />
        <StatTile icon={<CalendarDays />} label="Link expiry" value={<span className="text-base">{date(data.linkExpiresAt, true)}</span>} />
      </div>
      {data.device && <SessionDeviceCard device={data.device} />}
    </header>
  );
}

export function ReportSummary({ data }: { data: ReportData }) {
  if (!data.summary) return null;
  const bullets = toBullets(data.summary, 5);
  return (
    <ReportSection id="summary" title="Summary">
      <div className="max-w-[72ch] space-y-3">
        {bullets.length > 1 ? (
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed marker:text-muted-foreground">
            {bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        ) : (
          <ExpandableText text={data.summary} className="text-sm" />
        )}
        {bullets.length > 1 && toBullets(data.summary, 99).length > bullets.length && (
          <details className="text-sm text-muted-foreground">
            <summary className="cursor-pointer text-xs font-medium text-primary">Read full summary</summary>
            <p className="mt-2 whitespace-pre-line leading-relaxed">{data.summary}</p>
          </details>
        )}
      </div>
    </ReportSection>
  );
}

/** Competencies: radar (3+ criteria) next to colour-coded bars. */
export function ReportSkills({ data }: { data: ReportData }) {
  const reduce = useReducedMotion();
  if (data.criteria.length === 0) return null;
  const radar = data.criteria.length >= 3;
  return (
    <ReportSection id="skills" title="Skills and competencies" meta={data.criteria.length}>
      <div className={cn("grid gap-6", radar && "lg:grid-cols-2")}>
        {radar && (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={data.criteria.map((c) => ({ name: c.name.length > 18 ? `${c.name.slice(0, 17)}…` : c.name, score: c.score }))} outerRadius="72%">
                <PolarGrid stroke="hsl(var(--border))" />
                <PolarAngleAxis dataKey="name" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                <PolarRadiusAxis domain={[0, 10]} tick={false} axisLine={false} />
                <Radar dataKey="score" stroke="hsl(var(--primary))" fill="hsl(var(--primary))" fillOpacity={0.2} isAnimationActive={!reduce} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="space-y-4">
          {data.criteria.map((c, i) => (
            <ScoreBar key={i} label={c.name} score={c.score} hint={c.reasoning} />
          ))}
        </div>
      </div>
    </ReportSection>
  );
}

export function ReportStrengths({ data }: { data: ReportData }) {
  if (data.strengths.length === 0 && data.concerns.length === 0) return null;
  const col = (title: string, items: string[], good: boolean) => (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">
        {title} <span className="font-normal text-muted-foreground">{items.length}</span>
      </h3>
      {items.length === 0 && <p className="text-sm text-muted-foreground">Nothing notable.</p>}
      <ul className="space-y-2.5">
        {items.map((s, i) => (
          <li key={i} className="flex gap-2.5 text-sm">
            {good ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
            )}
            <ExpandableText text={s} lines={2} />
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <ReportSection id="strengths" title="Strengths and concerns">
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        {col("Strengths", data.strengths, true)}
        {col("Concerns", data.concerns, false)}
      </div>
    </ReportSection>
  );
}

/** Coding round scores from `insights.codeEvaluations`. */
export function ReportCoding({ data }: { data: ReportData }) {
  if (data.coding.length === 0) return null;
  return (
    <ReportSection
      id="coding"
      title="Coding round"
      meta={data.coding.length}
      actions={
        data.scoreDistribution.coding !== null ? (
          <span className="text-sm font-semibold tabular-nums" style={{ color: scoreColor(data.scoreDistribution.coding) }}>
            Average {data.scoreDistribution.coding.toFixed(1)}/10
          </span>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {data.coding.map((c, i) => (
          <div key={`${c.label}-${i}`} className="rounded-lg border p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="font-medium">{c.label}</span>
              {c.language && <Badge variant="outline" className="font-normal">{c.language}</Badge>}
              <ScoreChip score={c.score} />
            </div>
            {c.question && (
              <p className="mb-1.5 text-xs text-muted-foreground">
                <span className="font-medium">Question: </span>
                {c.question}
              </p>
            )}
            {c.evaluation && <ExpandableText text={c.evaluation} className="text-sm" lines={3} />}
          </div>
        ))}
      </div>
    </ReportSection>
  );
}

export function ReportQuestions({ data }: { data: ReportData }) {
  const [open, setOpen] = useState<number | null>(0);
  const reduce = useReducedMotion();
  if (data.questions.length === 0) return null;
  return (
    <ReportSection
      id="questions"
      title="Question by question"
      meta={`${data.questions.length}${data.questionsScored !== data.questions.length ? `, ${data.questionsScored} scored` : ""}`}
    >
      <div className="space-y-2">
        {data.questions.map((q, i) => {
          const isOpen = open === i;
          const unscored = q.excludeFromScore || q.score === null;
          return (
            <div key={i} className="overflow-hidden rounded-lg border">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="flex-1 text-sm font-medium">
                  <span className="text-muted-foreground">Q{q.index}.</span> {q.question}
                </span>
                {unscored ? (
                  <Badge variant="outline" className="shrink-0 text-xs font-normal text-muted-foreground">
                    Not scored
                  </Badge>
                ) : (
                  <ScoreChip score={q.score!} />
                )}
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", isOpen && "rotate-180")} aria-hidden />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={reduce ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={reduce ? undefined : { height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <div className="space-y-3 border-t bg-muted/20 px-4 py-3">
                      {q.answerExcerpt && (
                        <blockquote className="flex gap-2 text-sm text-muted-foreground">
                          <MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                          <span>&ldquo;{q.answerExcerpt}&rdquo;</span>
                        </blockquote>
                      )}
                      {q.evaluation && (
                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">AI feedback</p>
                          <ExpandableText text={q.evaluation} className="text-sm" />
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        {q.highlights.length > 0 && (
                          <ul className="space-y-1">
                            {q.highlights.map((h, j) => (
                              <li key={j} className="flex gap-1.5 text-xs">
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" aria-hidden /> {h}
                              </li>
                            ))}
                          </ul>
                        )}
                        {q.improvements.length > 0 && (
                          <ul className="space-y-1">
                            {q.improvements.map((h, j) => (
                              <li key={j} className="flex gap-1.5 text-xs">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden /> {h}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </ReportSection>
  );
}

/** Integrity / anti-cheat overview with strike meter and link to the error log. */
export function ReportIntegrity({ data, sessionId }: { data: ReportData; sessionId: string }) {
  const clean = data.integrityStrikes === 0 && !data.disqualified;
  return (
    <ReportSection id="integrity" title="Integrity and anti-cheat" actions={<SessionErrorLogButton sessionId={sessionId} />}>
      <div className="space-y-4">
        {data.disqualified && (
          <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
            Disqualified: the interview ended automatically after {data.maxStrikes} anti-cheating strikes.
          </div>
        )}
        <div>
          <div className="mb-1.5 flex justify-between text-xs text-muted-foreground">
            <span>Strikes</span>
            <span className="tabular-nums">
              {data.integrityStrikes} of {data.maxStrikes}
            </span>
          </div>
          <div className="flex gap-1.5">
            {Array.from({ length: data.maxStrikes }, (_, i) => (
              <div
                key={i}
                className={cn("h-2 flex-1 rounded-full", i < data.integrityStrikes ? (data.disqualified ? "bg-red-500" : "bg-amber-500") : "bg-muted")}
              />
            ))}
          </div>
        </div>
        {clean ? (
          <p className="text-sm text-muted-foreground">No integrity events were recorded during this interview.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {data.integrity.map((e) => (
              <span key={e.label} className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                {e.label}
                <span className="rounded-full bg-amber-200/70 px-1.5 font-semibold dark:bg-amber-900/60">{e.count}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </ReportSection>
  );
}
