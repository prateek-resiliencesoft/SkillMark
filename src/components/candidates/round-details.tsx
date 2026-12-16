"use client";

import { StatTile } from "@/components/report/report-visuals";
import { RoundTwoReportView } from "@/components/round-two/report-view";
import { RescheduleRoundTwoButton } from "@/components/round-two/reschedule-dialog";
import { RoundTwoMedia } from "@/components/round-two/round-media";
import { TaskAnswers } from "@/components/round-two/room/task-history";
import { RecommendationBadge, RoundTwoStatusBadge } from "@/components/round-two/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  buildRoundTabs,
  buildTimeline,
  fmtScore,
  latestRound2,
  nextAction,
  parseRoundParam,
  resolveActiveRound,
  ROUND_QUERY_PARAM,
  withRoundParam,
  type Round1Facts,
  type Round2Facts,
  type RoundNumber,
  type RoundTab,
  type TabTone,
  type TimelineStep,
} from "@/lib/round-details";
import type { RoundTwoReport } from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { AlertTriangle, ArrowLeft, ArrowRight, CalendarDays, Check, Circle, Clock, Code2, ExternalLink, HelpCircle, Loader2, Star, Users, Video, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* ------------------------------------------------------------------ */
/*  State: rounds of one candidate + which one is shown (?round=)      */
/* ------------------------------------------------------------------ */

function readRoundParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(ROUND_QUERY_PARAM);
}

export interface CandidateRoundsState {
  /** True while the first Round 2 lookup is in flight (Round 1 can still render). */
  loading: boolean;
  tabs: RoundTab[];
  /** All Round 2 attempts, newest first. */
  attempts: Round2Facts[];
  /** Newest Round 2 attempt (drives the default round and the summary). */
  r2: Round2Facts | null;
  r1: Round1Facts;
  active: RoundNumber;
  setActive: (round: RoundNumber) => void;
  /** Round 2 exists, so the switcher is worth showing. */
  hasRound2: boolean;
}

/**
 * Rounds of one candidate and the selected round. The selection lives in `?round=` (replaceState,
 * so no navigation and other params are kept); without it the latest round that is in progress
 * or finished is opened.
 */
export function useCandidateRounds(candidateId: string | null | undefined, r1: Round1Facts): CandidateRoundsState {
  const q = trpc.roundTwo.roundsForCandidate.useQuery(
    { candidateId: candidateId ?? "" },
    {
      enabled: !!candidateId,
      retry: false,
      // Keep the switcher fresh while a round is happening / its report is being built.
      refetchInterval: (data) =>
        data?.some((r) => r.status === "live" || r.status === "scheduled" || r.reportStatus === "pending" || r.reportStatus === "generating")
          ? 15_000
          : false,
    },
  );
  const attempts = useMemo<Round2Facts[]>(() => (q.data ?? []) as Round2Facts[], [q.data]);
  const r2 = useMemo(() => latestRound2(attempts), [attempts]);
  const tabs = useMemo(() => buildRoundTabs(r1, r2), [r1, r2]);

  const [param, setParam] = useState<string | null>(() => readRoundParam());
  // A different candidate (or the panel re-opened) starts from the URL again.
  const prevCandidate = useRef<string | null | undefined>(candidateId);
  useEffect(() => {
    if (candidateId) setParam(readRoundParam());
  }, [candidateId]);
  useEffect(() => {
    const onPop = () => setParam(readRoundParam());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // Panel closed (a candidate → none): don't leave a stale ?round= behind for the next candidate.
  // Not on first load, where the candidate is simply not known yet (that used to drop a deep link).
  useEffect(() => {
    const was = prevCandidate.current;
    prevCandidate.current = candidateId;
    if (!was || candidateId || !readRoundParam()) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withRoundParam(window.location.search, null)}${window.location.hash}`);
    setParam(null);
  }, [candidateId]);

  const active = resolveActiveRound(param, tabs, r2);
  const setActive = useCallback((round: RoundNumber) => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withRoundParam(window.location.search, round)}${window.location.hash}`);
    setParam(String(round));
  }, []);

  return { loading: q.isLoading && !!candidateId, tabs, attempts, r2, r1, active, setActive, hasRound2: !!r2 };
}

/* ------------------------------------------------------------------ */
/*  Switcher bar: tabs + stage summary + timeline                      */
/* ------------------------------------------------------------------ */

const TONE: Record<TabTone, string> = {
  neutral: "border-muted-foreground/30 text-muted-foreground",
  info: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400",
  live: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400",
  success: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  warning: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  danger: "border-destructive/40 bg-destructive/10 text-destructive",
};

function TimelineDot({ step }: { step: TimelineStep }) {
  const base = "flex h-4 w-4 items-center justify-center rounded-full border";
  if (step.state === "done") return <span className={cn(base, "border-emerald-500 bg-emerald-500 text-white")}><Check className="h-2.5 w-2.5" /></span>;
  if (step.state === "failed") return <span className={cn(base, "border-destructive bg-destructive text-white")}><X className="h-2.5 w-2.5" /></span>;
  if (step.state === "current") return <span className={cn(base, "border-primary text-primary")}><Circle className="h-2 w-2 fill-current" /></span>;
  return <span className={cn(base, "border-muted-foreground/30 text-muted-foreground/40")} />;
}

export function RoundSwitcher({
  state,
  onBack,
  className,
}: {
  state: CandidateRoundsState;
  /** Optional back link rendered at the left (used where the page has no back button of its own). */
  onBack?: () => void;
  className?: string;
}) {
  const { tabs, active, setActive, r1, r2, loading } = state;
  const next = nextAction(r1, r2);
  const steps = buildTimeline(r1, r2);

  return (
    <div className={cn("space-y-2 border-b bg-background px-5 py-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        {onBack && (
          <Button size="sm" variant="ghost" className="-ml-2 h-8 px-2" onClick={onBack}>
            <ArrowLeft className="mr-1 h-4 w-4" /> Back
          </Button>
        )}
        <div
          role="tablist"
          aria-label="Interview round"
          className={cn("inline-flex flex-wrap gap-1.5 rounded-xl bg-muted/50 p-1", tabs.length < 2 && !loading && "hidden")}
        >
          {tabs.map((t) => {
            const selected = t.round === active;
            return (
              <button
                key={t.round}
                role="tab"
                type="button"
                aria-selected={selected}
                disabled={!t.available}
                onClick={() => setActive(t.round)}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition",
                  selected ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                )}
              >
                <span className="flex flex-col leading-tight">
                  <span className={cn("font-medium", selected && "text-foreground")}>
                    {t.label} <span className="font-normal text-muted-foreground">· {t.kind}</span>
                  </span>
                </span>
                <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-medium", TONE[t.tone])}>
                  {t.status}
                  {t.score ? ` · ${t.score}` : ""}
                </span>
                {t.active && !selected && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" aria-label="Needs attention" />}
              </button>
            );
          })}
          {loading && (
            <span className="flex items-center px-2 text-xs text-muted-foreground">
              <Loader2 className="mr-1 h-3 w-3 animate-spin" /> Checking Round 2…
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-foreground">
          <ArrowRight className="h-3 w-3 text-primary" /> Next: {next.label}
        </span>
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground" aria-label="Interview progress">
          {steps.map((s, i) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <TimelineDot step={s} />
              <span className={cn(s.state === "current" && "font-medium text-foreground")}>
                {s.label}
                {s.detail ? ` (${s.detail})` : ""}
              </span>
              {i < steps.length - 1 && <span className="text-muted-foreground/40">›</span>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Round 2 panel                                                      */
/* ------------------------------------------------------------------ */

function fmtDate(d: string | null | undefined) {
  if (!d) return null;
  const date = new Date(d);
  return isNaN(date.getTime())
    ? d
    : date.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function fmtDuration(startedAt: string | null, endedAt: string | null): string | null {
  if (!startedAt || !endedAt) return null;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const m = Math.round(ms / 60_000);
  return m < 1 ? "<1 min" : `${m} min`;
}

function Section({ title, icon: Icon, children, aside }: { title: string; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold">
          {Icon && <Icon className="h-3.5 w-3.5 text-primary" />}
          {title}
        </h4>
        {aside}
      </div>
      {children}
    </section>
  );
}

function EmptyState({ icon: Icon = Video, title, hint, children }: { icon?: React.ComponentType<{ className?: string }>; title: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center">
      <Icon className="h-6 w-6 text-muted-foreground/60" />
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>}
      {children}
    </div>
  );
}

/** Round 2 of the candidate sheet (latest attempt + attempt picker). */
export function RoundTwoPanel({
  state,
  onSchedule,
}: {
  state: CandidateRoundsState;
  /** Opens the schedule sheet (draft / cancelled / no-show). Without it, links to the Round 2 page. */
  onSchedule?: () => void;
}) {
  const { attempts, r2 } = state;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const attempt = attempts.find((a) => a.id === pickedId) ?? r2;
  if (state.loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  return <ManualRoundBody attempt={attempt} attempts={attempts} onPick={setPickedId} roundNumber={2} onSchedule={onSchedule} />;
}

/**
 * Any manual (live panel) round on the session screen, by its interview id. Draft actions come
 * from the caller (Continue / Remove), so a draft is never a dead end.
 */
export function ManualRoundPanel({
  roundTwoId,
  roundNumber,
  draftActions,
}: {
  roundTwoId: string;
  roundNumber: number;
  draftActions?: React.ReactNode;
}) {
  const q = trpc.roundTwo.get.useQuery({ id: roundTwoId }, { retry: false });
  const row = q.data?.round;
  if (q.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (q.isError || !row) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1">Could not load round {roundNumber}: {q.error?.message ?? "not found"}</span>
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          Retry
        </Button>
      </div>
    );
  }
  const attempt: Round2Facts = {
    id: roundTwoId,
    status: row.status as string,
    reportStatus: (row.reportStatus as string) ?? "none",
    scheduledAt: (row.scheduledAt as string | null) ?? null,
    startedAt: (row.startedAt as string | null) ?? null,
    endedAt: (row.endedAt as string | null) ?? null,
    createdAt: null,
    title: (row.title as string | null) ?? null,
    overallScore: null,
    recommendation: null,
  };
  return <ManualRoundBody attempt={attempt} attempts={[]} onPick={() => {}} roundNumber={roundNumber} draftActions={draftActions} />;
}

function ManualRoundBody({
  attempt,
  attempts,
  onPick,
  roundNumber,
  onSchedule,
  draftActions,
}: {
  attempt: Round2Facts | null;
  attempts: Round2Facts[];
  onPick: (id: string) => void;
  roundNumber: number;
  onSchedule?: () => void;
  draftActions?: React.ReactNode;
}) {
  const setPickedId = onPick;
  const R = `Round ${roundNumber}`;
  const id = attempt?.id ?? "";

  const q = trpc.roundTwo.get.useQuery(
    { id },
    {
      enabled: !!id,
      retry: false,
      refetchInterval: (d) =>
        d?.round.reportStatus === "pending" || d?.round.reportStatus === "generating" || d?.round.status === "live"
          ? 8000
          : d?.round.status === "scheduled"
            ? 20_000
            : false,
    },
  );
  const ended = attempt?.status === "ended";
  // Tasks given to the candidate with their answers (status, code + run output, whiteboard preview).
  const tasksQ = trpc.roundTwo.tasks.useQuery({ id }, { enabled: !!id && (ended || attempt?.status === "live"), retry: false, refetchInterval: attempt?.status === "live" ? 8000 : false });
  const [showTranscript, setShowTranscript] = useState(false);
  const live = trpc.roundTwo.live.useQuery({ id }, { enabled: !!id && ended && showTranscript, retry: false });

  if (!attempt) {
    return (
      <EmptyState title={`No ${R} yet`} hint={`Approve round ${roundNumber - 1}, then schedule the live panel interview.`}>
        {onSchedule && (
          <Button size="sm" onClick={onSchedule}>
            <Video className="mr-1.5 h-3.5 w-3.5" /> Schedule {R}
          </Button>
        )}
      </EmptyState>
    );
  }

  const round = q.data?.round;
  const report = (round?.report ?? null) as RoundTwoReport | null;
  const reportStatus = round?.reportStatus ?? attempt.reportStatus;
  const status = round?.status ?? attempt.status;
  const joinable = status === "scheduled" || status === "live";
  const scheduledAt = round?.scheduledAt ?? attempt.scheduledAt;
  const duration = fmtDuration(round?.startedAt ?? attempt.startedAt, round?.endedAt ?? attempt.endedAt);
  const participants = q.data?.participants ?? [];
  const scorecards = q.data?.scorecards ?? [];
  const planCount = Array.isArray(round?.questionPlan) ? round!.questionPlan.length : 0;
  const tasks = tasksQ.data ?? [];
  const candFeedback = round as { candidateRating?: number | null; candidateFeedback?: string | null; candidateFeedbackAt?: string | null } | undefined;

  return (
    <div className="space-y-4">
      {attempts.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Attempt</span>
          {[...attempts].reverse().map((a, i) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setPickedId(a.id)}
              className={cn(
                "rounded-full border px-2.5 py-0.5",
                a.id === attempt.id ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted",
              )}
            >
              #{i + 1} · {a.status.replace("_", "-")}
            </button>
          ))}
        </div>
      )}

      <Section
        title={attempt.title || `${R} live interview`}
        icon={Video}
        aside={<RoundTwoStatusBadge status={status} />}
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile
            icon={<Clock className="h-4 w-4" />}
            label="Duration"
            value={duration ?? "—"}
          />
          <StatTile
            icon={<Users className="h-4 w-4" />}
            label="Panel"
            value={participants.length ? `${participants.length} ${participants.length === 1 ? "person" : "people"}` : "—"}
          />
          <StatTile
            icon={<HelpCircle className="h-4 w-4" />}
            label="Planned questions"
            value={planCount || "—"}
          />
          <StatTile
            icon={<CalendarDays className="h-4 w-4" />}
            label={round?.endedAt ?? attempt.endedAt ? "Ended" : "Scheduled"}
            value={
              <span className="text-sm font-semibold">
                {fmtDate(round?.endedAt ?? attempt.endedAt ?? scheduledAt) ?? "—"}
              </span>
            }
          />
        </div>
        {(scheduledAt || round?.startedAt || attempt.startedAt) && (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            {scheduledAt && <span>Scheduled: <strong className="font-medium text-foreground">{fmtDate(scheduledAt)}</strong></span>}
            {(round?.startedAt ?? attempt.startedAt) && (
              <span>Started: <strong className="font-medium text-foreground">{fmtDate(round?.startedAt ?? attempt.startedAt)}</strong></span>
            )}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {joinable && (
            <Button size="sm" asChild>
              <Link href={`/r2/${id}/room`}>
                <Video className="mr-1.5 h-3.5 w-3.5" /> {status === "live" ? "Rejoin room" : "Start / join room"}
              </Link>
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <Link href={`/round-two/${id}`}>
              Open {R} page <ExternalLink className="ml-1.5 h-3 w-3" />
            </Link>
          </Button>
          {status === "draft" && onSchedule && (
            <Button size="sm" onClick={onSchedule}>
              Continue scheduling
            </Button>
          )}
          {status !== "draft" && <RescheduleRoundTwoButton roundId={id} status={status} canManage={!!q.data?.canManage} />}
          {status === "draft" && draftActions}
        </div>
      </Section>

      {q.isError && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Could not load this round: {q.error.message}
        </div>
      )}
      {q.isLoading && <Skeleton className="h-32 w-full" />}

      {/* Outcome by state */}
      {status === "draft" && (
        <EmptyState title={`${R} is still a draft`} hint="The question plan is saved, but the panel and the candidate have not been invited yet. Continue it to schedule, or remove it." />
      )}
      {status === "scheduled" && (
        <EmptyState icon={Users} title="Waiting for the interview" hint="The report, code submissions and panel feedback appear here once the live round has ended." />
      )}
      {status === "live" && (
        <>
          <EmptyState icon={Video} title={`${R} is happening now`} hint="This view updates by itself. The report and feedback show up after the interview ends." />
          {tasks.length > 0 && (
            <Section title="Coding & whiteboard tasks so far" icon={Code2}>
              <TaskAnswers items={tasks} />
            </Section>
          )}
        </>
      )}
      {(status === "cancelled" || status === "no_show") && (
        <EmptyState
          icon={AlertTriangle}
          title={status === "no_show" ? "The candidate did not join" : `This ${R} was cancelled`}
          hint="Reschedule to create a new attempt. Earlier rounds are unchanged."
        />
      )}

      {ended && (
        <>
          {round?.endReason === "auto_empty" && (
            <p className="rounded-lg border border-amber-600/40 bg-amber-600/5 p-3 text-xs">
              Closed automatically because the interview panel left the room. Use Reschedule to run it again; this attempt stays here as history.
            </p>
          )}
          {reportStatus === "ready" && report ? (
            <RoundTwoReportView report={report} />
          ) : reportStatus === "failed" ? (
            <EmptyState icon={AlertTriangle} title={`The ${R} report failed to generate`} hint={`Open the ${R} page to retry it.`}>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/round-two/${id}`}>Open {R} page</Link>
              </Button>
            </EmptyState>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {reportStatus === "generating" ? `Transcribing the recording, then writing the ${R} report.` : `The ${R} report is queued.`} This page updates by itself.
            </div>
          )}

          <Section title="Coding & whiteboard tasks" icon={Code2}>
            {tasksQ.isLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : tasks.length === 0 ? (
              <p className="text-xs text-muted-foreground">No coding or drawing task was given in this round.</p>
            ) : (
              <TaskAnswers items={tasks} />
            )}
          </Section>

          <Section title="Panel feedback" icon={Users}>
            {q.isLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : scorecards.length === 0 ? (
              <p className="text-xs text-muted-foreground">No panel feedback has been submitted yet.</p>
            ) : (
              <ul className="space-y-3">
                {scorecards.map((c) => {
                  const name = (c.userName as string | null) || "Interviewer";
                  const rating = typeof c.overallRating === "number" ? c.overallRating : null;
                  const avgVal = fmtScore(avgScore(c.scores));
                  return (
                    <li key={c.id as string} className="space-y-2 rounded-lg border bg-muted/15 p-3.5 text-sm">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                          {name.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-medium">{name}</span>
                        <RecommendationBadge value={c.recommendation as string | null} />
                        {avgVal && (
                          <span className="rounded-full border bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                            Avg {avgVal}/5
                          </span>
                        )}
                        {rating != null && (
                          <span className="ml-auto inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                            <span className="flex items-center gap-0.5" aria-hidden>
                              {[1, 2, 3, 4, 5].map((n) => (
                                <Star
                                  key={n}
                                  className={cn("h-3.5 w-3.5", n <= rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30")}
                                />
                              ))}
                            </span>
                            <span>{rating}/5</span>
                          </span>
                        )}
                      </div>
                      {(c.strengths || c.concerns) ? (
                        <div className="grid gap-2 text-xs sm:grid-cols-2">
                          {c.strengths ? (
                            <div className="rounded-md bg-green-50/70 p-2 dark:bg-green-950/20">
                              <span className="font-semibold text-green-800 dark:text-green-300">Strengths:</span>{" "}
                              {c.strengths as string}
                            </div>
                          ) : null}
                          {c.concerns ? (
                            <div className="rounded-md bg-amber-50/70 p-2 dark:bg-amber-950/20">
                              <span className="font-semibold text-amber-800 dark:text-amber-300">Concerns:</span>{" "}
                              {c.concerns as string}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                      {c.comments ? <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{c.comments as string}</p> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {candFeedback?.candidateFeedbackAt ? (
            <Section title="Candidate's feedback on the interview" icon={Star}>
              <div className="flex items-center gap-0.5" aria-label={`${candFeedback.candidateRating ?? 0} of 5 stars`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star key={n} className={n <= (candFeedback.candidateRating ?? 0) ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4 text-muted-foreground/40"} />
                ))}
              </div>
              <p className="mt-1.5 whitespace-pre-wrap text-sm">{candFeedback.candidateFeedback || <span className="text-muted-foreground">No comment.</span>}</p>
            </Section>
          ) : null}

          <Section title="Recording and snapshots" icon={Video}>
            <RoundTwoMedia id={id} compact />
          </Section>

          <Section
            title="Transcript"
            aside={
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setShowTranscript((v) => !v)}>
                {showTranscript ? "Hide" : "Show"}
              </button>
            }
          >
            {!showTranscript ? (
              <p className="text-xs text-muted-foreground">Hidden. Show it to read the live conversation.</p>
            ) : live.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : (live.data?.transcript.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">No transcript was saved for this round.</p>
            ) : (
              <div className="code-scrollbar max-h-80 space-y-1.5 overflow-y-auto rounded-md border p-2 text-xs">
                {live.data!.transcript.map((s) => (
                  <p key={s.id as string}>
                    <span className="font-semibold">{s.speakerRole === "candidate" ? "Candidate" : (s.speakerName as string) || "Interviewer"}:</span> {s.text as string}
                  </p>
                ))}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

function avgScore(scores: unknown): number | null {
  if (!scores || typeof scores !== "object") return null;
  const v = Object.values(scores as Record<string, unknown>).filter((n): n is number => typeof n === "number");
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export { parseRoundParam };
