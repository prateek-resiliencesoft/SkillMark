"use client";

import { ReasoningTimeline } from "@/components/ai/reasoning-timeline";
import { CATEGORY_LABELS } from "@/components/round-two/plan-editor";
import { StyleTable } from "@/components/round-two/report-view";
import { CvViewerPanel } from "@/components/session/cv-viewer-panel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  RECOMMENDATIONS,
  RECOMMENDATION_LABELS,
  ROUND2_RUBRIC,
  type CopilotFlag,
  type CopilotSuggestion,
  type QuestionPlanItem,
  type Recommendation,
  type Round1Context,
} from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import type { AppRouter } from "@/server/routers/_app";
import type { inferRouterOutputs } from "@trpc/server";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileText,
  Gauge,
  ListChecks,
  Loader2,
  Lock,
  MessageSquareText,
  NotebookPen,
  RefreshCw,
  Scale,
  Send,
  Sparkles,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ElementType } from "react";

const TABS: { id: string; label: string; icon: ElementType; group: "assist" | "brief" | "live" | "decide" }[] = [
  { id: "copilot", label: "Copilot", icon: Sparkles, group: "assist" },
  { id: "plan", label: "Plan", icon: ListChecks, group: "brief" },
  { id: "round1", label: "Round 1", icon: ClipboardList, group: "brief" },
  { id: "cv", label: "CV", icon: FileText, group: "brief" },
  { id: "transcript", label: "Transcript", icon: MessageSquareText, group: "live" },
  { id: "notes", label: "Notes", icon: NotebookPen, group: "live" },
  { id: "compare", label: "Compare", icon: Scale, group: "live" },
  { id: "score", label: "Score", icon: Star, group: "decide" },
];
type TabId = (typeof TABS)[number]["id"];

const SUGGESTION_STYLE: Record<CopilotSuggestion["type"], string> = {
  follow_up: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  cross_check: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  new_topic: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  clarify: "bg-slate-500/10 text-slate-700 dark:text-slate-300",
};

const FLAG_STYLE: Record<CopilotFlag["kind"], string> = {
  contradiction: "border-amber-600/50",
  vague: "border-slate-500/40",
  possible_assistance: "border-red-600/50",
  red_flag: "border-red-600/50",
  strength: "border-green-600/50",
};

const RUBRIC: readonly string[] = ROUND2_RUBRIC;

type LiveData = inferRouterOutputs<AppRouter>["roundTwo"]["live"];
type LiveScores = NonNullable<LiveData["liveScores"]>;

export function PanelSidebar({
  roundTwoId,
  plan,
  round1,
  myRole,
  live,
  myScorecard,
  candidateId,
  candidateName,
}: {
  roundTwoId: string;
  plan: QuestionPlanItem[];
  round1: Round1Context;
  myRole: string;
  live: LiveData | undefined;
  myScorecard: Record<string, unknown> | null;
  candidateId?: string | null;
  candidateName?: string | null;
}) {
  const [tab, setTab] = useState<TabId>("copilot");
  const lastFlagCount = useRef(0);
  const [newFlags, setNewFlags] = useState(0);

  useEffect(() => {
    const n = live?.flags.length ?? 0;
    if (n > lastFlagCount.current && tab !== "copilot" && tab !== "compare") setNewFlags(n - lastFlagCount.current);
    lastFlagCount.current = n;
  }, [live?.flags.length, tab]);

  const visibleTabs = TABS.filter((t) => t.id !== "score" || myRole !== "observer");
  const active = visibleTabs.find((t) => t.id === tab) ?? visibleTabs[0];

  return (
    <div className="flex h-full min-h-0">
      <nav
        aria-label="Panel sections"
        className="flex w-14 shrink-0 flex-col items-center gap-0.5 border-r bg-muted/30 py-2"
      >
        {visibleTabs.map((t) => {
          const Icon = t.icon;
          const on = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              title={t.label}
              aria-label={t.label}
              aria-current={on ? "page" : undefined}
              onClick={() => {
                setTab(t.id);
                if (t.id === "copilot" || t.id === "compare") setNewFlags(0);
              }}
              className={cn(
                "relative flex h-10 w-10 flex-col items-center justify-center rounded-lg transition-colors",
                on
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
              <span className="mt-0.5 max-w-[2.75rem] truncate text-[9px] font-medium leading-none">
                {t.label}
              </span>
              {t.id === "copilot" && newFlags > 0 && (
                <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-amber-500" aria-hidden />
              )}
            </button>
          );
        })}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
          <div>
            <div className="text-sm font-semibold tracking-tight">{active.label}</div>
            <p className="text-[11px] text-muted-foreground">
              {active.id === "copilot" && "Live assist · private to the panel"}
              {active.id === "plan" && "Question plan for this round"}
              {active.id === "round1" && "AI interview summary & claims"}
              {active.id === "cv" && "Resume on file"}
              {active.id === "transcript" && "What was said (both sides)"}
              {active.id === "notes" && "Panel notes & private chat"}
              {active.id === "compare" && "Round 1 ↔ Round 2 signals"}
              {active.id === "score" && "Your scorecard for the report"}
            </p>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {tab === "copilot" && <CopilotTab roundTwoId={roundTwoId} live={live} plan={plan} />}
          {tab === "plan" && <PlanTab roundTwoId={roundTwoId} plan={plan} covered={live?.coveredQuestionIds ?? []} />}
          {tab === "transcript" && <TranscriptTab live={live} />}
          {tab === "round1" && <Round1Tab ctx={round1} />}
          {tab === "cv" && (
            <CvTab ctx={round1} candidateId={candidateId} candidateName={candidateName} />
          )}
          {tab === "compare" && <CompareTab live={live} />}
          {tab === "notes" && <NotesTab roundTwoId={roundTwoId} live={live} />}
          {tab === "score" && (
            <ScorecardTab roundTwoId={roundTwoId} initial={myScorecard} aiScores={live?.liveScores ?? null} />
          )}
        </div>
      </div>
    </div>
  );
}

function CopilotTab({ roundTwoId, live, plan }: { roundTwoId: string; live: LiveData | undefined; plan: QuestionPlanItem[] }) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [ask, setAsk] = useState("");
  const mutation = trpc.roundTwo.askCopilot.useMutation({
    onSuccess: () => {
      setAsk("");
      void utils.roundTwo.live.invalidate({ id: roundTwoId });
    },
    onError: (err) => toast({ title: "Copilot", description: err.message, variant: "destructive" }),
  });
  const latest = live?.copilot[0];
  const earlier = live?.copilot.slice(1, 6) ?? [];
  const heard = live?.transcript.length ?? 0;
  const candidateLines = live?.transcript.filter((t) => t.speakerRole === "candidate").length ?? 0;
  const planText = useMemo(() => new Map(plan.map((q) => [q.id, q.text])), [plan]);
  const recentFlags = (live?.flags ?? []).slice(0, 6);

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-[1] -mx-3 space-y-2 border-b bg-card/95 px-3 pb-3 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <div className="flex gap-2">
          <Textarea
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                mutation.mutate({ id: roundTwoId, text: ask.trim() || undefined });
              }
            }}
            rows={2}
            className="min-h-[2.75rem] text-sm"
            placeholder="Ask AI, e.g. 'How do I test their migration claim?'"
          />
          <Button
            size="icon"
            className="h-10 w-10 shrink-0"
            onClick={() => mutation.mutate({ id: roundTwoId, text: ask.trim() || undefined })}
            disabled={mutation.isLoading}
            aria-label={ask.trim() ? "Ask copilot" : "Refresh suggestions"}
            title={ask.trim() ? "Ask" : "Refresh"}
          >
            {mutation.isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : ask.trim() ? (
              <Send className="h-4 w-4" aria-hidden />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden />
            )}
          </Button>
        </div>
        {live?.liveSummary ? (
          <div className="rounded-lg border bg-muted/40 px-2.5 py-2">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Live summary
            </div>
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">{live.liveSummary}</p>
          </div>
        ) : null}
      </div>

      {live?.aiError && (
        <div className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <div>
            <div className="font-semibold">
              {live.aiError.stage === "scoring" ? "Live scoring" : "Copilot"} couldn&apos;t run
            </div>
            <div>{live.aiError.message}</div>
          </div>
        </div>
      )}

      {mutation.isLoading && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Analysing…
        </div>
      )}

      {latest ? (
        <div className="space-y-4">
          {latest.ask && (
            <p className="text-xs text-muted-foreground">
              {latest.ask.by} asked: “{latest.ask.text}”
            </p>
          )}

          {latest.answerCheck && (
            <section className="space-y-2.5 rounded-xl border border-primary/25 bg-primary/[0.04] p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <ListChecks className="h-3.5 w-3.5 text-primary" aria-hidden />
                How they answered
              </div>
              <div className="space-y-2 text-xs leading-relaxed">
                <p>
                  <span className="font-medium text-muted-foreground">You asked </span>
                  {latest.answerCheck.question}
                </p>
                <p>
                  <span className="font-medium text-muted-foreground">They replied </span>
                  {latest.answerCheck.answerSummary}
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {latest.answerCheck.keyPoints.length > 0 && (
                  <div className="rounded-lg bg-background/80 p-2 ring-1 ring-border/60">
                    <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" aria-hidden /> Covered
                    </div>
                    <ul className="space-y-0.5 text-xs text-muted-foreground">
                      {latest.answerCheck.keyPoints.map((p, i) => (
                        <li key={i}>• {p}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {latest.answerCheck.gaps.length > 0 && (
                  <div className="rounded-lg bg-background/80 p-2 ring-1 ring-border/60">
                    <div className="mb-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      Still missing
                    </div>
                    <ul className="space-y-0.5 text-xs text-muted-foreground">
                      {latest.answerCheck.gaps.map((p, i) => (
                        <li key={i}>• {p}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Say next
            </div>
            {latest.suggestions.map((s, i) => (
              <div
                key={i}
                className={cn(
                  "rounded-xl border bg-background p-3 shadow-sm",
                  i === 0 && "border-primary/40 ring-1 ring-primary/15",
                )}
              >
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  {i === 0 && (
                    <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground">
                      next
                    </span>
                  )}
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                      SUGGESTION_STYLE[s.type],
                    )}
                  >
                    {s.type.replace("_", " ")}
                  </span>
                </div>
                <p className="text-sm font-medium leading-snug">{s.question}</p>
                {s.reason && <p className="mt-1 text-xs text-muted-foreground">{s.reason}</p>}
                {s.planId && planText.get(s.planId) && (
                  <p className="mt-1.5 truncate text-[10px] text-muted-foreground">
                    From plan: {planText.get(s.planId)}
                  </p>
                )}
              </div>
            ))}
          </section>
          {!!latest.steps?.length && (
            <ReasoningTimeline steps={latest.steps} title="How the copilot got here" collapsible defaultOpen={false} />
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
          {!heard
            ? "Waiting for live transcript. If people are talking and Transcript stays empty, the transcription agent isn’t receiving audio."
            : !candidateLines
              ? "Admit the candidate, then wait for their first answer — or press sparkle to refresh."
              : "Analysing the latest answers… press sparkle to refresh."}
        </div>
      )}

      <LiveScoresCard roundTwoId={roundTwoId} live={live} />

      {recentFlags.length > 0 && (
        <section className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Signals
          </div>
          {recentFlags.map((f, i) => (
            <FlagCard key={i} flag={f} />
          ))}
        </section>
      )}

      {earlier.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Earlier suggestions</summary>
          <ul className="mt-1.5 space-y-1">
            {earlier.flatMap((e) =>
              e.suggestions.map((s, i) => (
                <li key={`${e.id}-${i}`} className="text-muted-foreground">
                  • {s.question}
                </li>
              )),
            )}
          </ul>
        </details>
      )}
    </div>
  );
}

const REC_TONE: Record<string, string> = {
  strong_no: "text-red-700 dark:text-red-400",
  no: "text-red-700 dark:text-red-400",
  lean_no: "text-amber-700 dark:text-amber-400",
  lean_yes: "text-emerald-700 dark:text-emerald-400",
  yes: "text-emerald-700 dark:text-emerald-400",
  strong_yes: "text-emerald-700 dark:text-emerald-400",
};

/** AI's suggested rubric scores during the interview. Suggestions only; the panel scores. */
function LiveScoresCard({ roundTwoId, live }: { roundTwoId: string; live: LiveData | undefined }) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const refresh = trpc.roundTwo.scoreLive.useMutation({
    onSuccess: () => void utils.roundTwo.live.invalidate({ id: roundTwoId }),
    onError: (err) => toast({ title: "Live scoring", description: err.message, variant: "destructive" }),
  });
  if (live && !live.liveScoringEnabled) return null;
  const ls = live?.liveScores ?? null;
  return (
    <div className="rounded-xl border bg-card p-3 text-card-foreground shadow-sm">
      <div className="mb-2 flex items-center gap-1.5">
        <Gauge className="h-3.5 w-3.5 text-primary" aria-hidden />
        <span className="text-xs font-semibold">Live AI scores</span>
        <span className="text-[10px] text-muted-foreground">suggestions · you decide</span>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto h-6 w-6"
          onClick={() => refresh.mutate({ id: roundTwoId })}
          disabled={refresh.isLoading}
          aria-label="Refresh live scores"
        >
          {refresh.isLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          )}
        </Button>
      </div>
      {ls ? (
        <LiveScoreRows scores={ls} />
      ) : (
        <p className="text-xs text-muted-foreground">
          Scores appear after a few answers (about once a minute).
        </p>
      )}
    </div>
  );
}

function LiveScoreRows({ scores }: { scores: LiveScores }) {
  return (
    <div className="space-y-1.5">
      {scores.scores.map((c) => (
        <div key={c.criterion} className="text-xs">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{c.criterion}</span>
            <span className="tabular-nums font-semibold">{c.score != null ? `${c.score}/5` : "—"}</span>
          </div>
          {c.reason && <p className="text-[11px] text-muted-foreground">{c.reason}</p>}
          {c.evidence && (
            <p className="text-[11px] italic text-muted-foreground">
              “{c.evidence}”{c.verified === false && " (quote not found in transcript)"}
            </p>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between border-t pt-1.5 text-[11px]">
        <span className={cn("font-semibold", scores.recommendation ? REC_TONE[scores.recommendation] : "text-muted-foreground")}>
          {scores.recommendation ? RECOMMENDATION_LABELS[scores.recommendation] : "Too early to recommend"}
        </span>
        <span className="text-muted-foreground">confidence {Math.round((scores.confidence ?? 0) * 100)}%</span>
      </div>
      {scores.summary && <p className="text-[11px] text-muted-foreground">{scores.summary}</p>}
    </div>
  );
}

function FlagCard({ flag }: { flag: CopilotFlag }) {
  return (
    <div className={cn("rounded-md border-l-4 border bg-card p-2 text-xs", FLAG_STYLE[flag.kind])}>
      <div className="flex items-center gap-1 font-semibold capitalize">
        {flag.kind !== "strength" && <AlertTriangle className="h-3 w-3" />}
        {flag.kind.replace("_", " ")}
        {flag.verified === false && (
          <span className="ml-auto rounded bg-muted px-1 py-0.5 text-[10px] font-normal normal-case text-muted-foreground">quote not found in transcript</span>
        )}
      </div>
      <p className="mt-0.5">{flag.detail}</p>
      {flag.quote && <p className="mt-0.5 italic text-muted-foreground">Now: “{flag.quote}”</p>}
      {flag.round1Quote && <p className="italic text-muted-foreground">Round 1: “{flag.round1Quote}”</p>}
    </div>
  );
}

function PlanTab({ roundTwoId, plan, covered }: { roundTwoId: string; plan: QuestionPlanItem[]; covered: string[] }) {
  const utils = trpc.useUtils();
  const set = trpc.roundTwo.setCovered.useMutation({ onSuccess: () => void utils.roundTwo.live.invalidate({ id: roundTwoId }) });
  const coveredSet = new Set(covered);
  const done = plan.filter((q) => coveredSet.has(q.id)).length;
  const pct = plan.length ? Math.round((done / plan.length) * 100) : 0;
  return (
    <div className="space-y-3">
      <div className="rounded-xl border bg-muted/30 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-medium">
            {done} of {plan.length} covered
          </span>
          <span className="tabular-nums text-muted-foreground">{pct}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {plan.map((q, i) => (
        <label
          key={q.id}
          className={cn(
            "flex gap-2.5 rounded-xl border bg-background p-3 shadow-sm transition-opacity",
            coveredSet.has(q.id) && "opacity-55",
          )}
        >
          <Checkbox
            className="mt-0.5"
            checked={coveredSet.has(q.id)}
            onCheckedChange={(v) => set.mutate({ id: roundTwoId, questionId: q.id, covered: v === true })}
          />
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Q{i + 1} · {CATEGORY_LABELS[q.category]}
              {q.minutes ? ` · ${q.minutes} min` : ""}
            </div>
            <p className="mt-0.5 text-sm leading-snug">{q.text}</p>
            {q.followUps?.map((f, k) => (
              <p key={k} className="mt-1 text-xs text-muted-foreground">
                ↳ {f}
              </p>
            ))}
          </div>
        </label>
      ))}
    </div>
  );
}

function TranscriptTab({ live }: { live: LiveData | undefined }) {
  const bottom = useRef<HTMLDivElement>(null);
  const n = live?.transcript.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [n]);
  if (!n) {
    return (
      <div className="space-y-2 rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
        <p>Live transcript appears once people start talking.</p>
        {live?.transcriptEmptyHint ? (
          <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-400">{live.transcriptEmptyHint}</p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {live!.transcript.map((s) => {
        const isCandidate = s.speakerRole === "candidate";
        return (
          <div
            key={s.id as string}
            className={cn(
              "rounded-xl border px-3 py-2 text-sm",
              isCandidate ? "border-primary/20 bg-primary/[0.04]" : "bg-background",
            )}
          >
            <div className="mb-0.5 flex items-baseline gap-1.5">
              <span className={cn("text-xs font-semibold", isCandidate ? "text-primary" : "text-foreground")}>
                {isCandidate ? "Candidate" : (s.speakerName as string) || "Interviewer"}
              </span>
              <span className="text-[10px] tabular-nums text-muted-foreground">
                {formatOffset(s.startMs as number)}
              </span>
            </div>
            <p className="leading-relaxed">{s.text as string}</p>
          </div>
        );
      })}
      <div ref={bottom} />
    </div>
  );
}

function formatOffset(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Round1Tab({ ctx }: { ctx: Round1Context }) {
  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-xl border bg-muted/30 p-3">
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-bold tracking-tight">
            {ctx.overallScore != null ? ctx.overallScore.toFixed(1) : "—"}
          </span>
          <span className="text-xs text-muted-foreground">/ 10 · Round 1</span>
        </div>
        {ctx.interviewTitle && (
          <p className="mt-1 text-xs text-muted-foreground">{ctx.interviewTitle}</p>
        )}
      </div>
      {ctx.summary && (
        <section>
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Summary
          </div>
          <p className="whitespace-pre-wrap leading-relaxed text-foreground/90">{ctx.summary}</p>
        </section>
      )}
      {ctx.strengths?.length ? (
        <section className="rounded-xl border border-emerald-600/20 bg-emerald-600/[0.04] p-3">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Strengths
          </div>
          <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed">
            {ctx.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {ctx.weaknesses?.length ? (
        <section className="rounded-xl border border-amber-600/20 bg-amber-500/[0.04] p-3">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
            Probe these
          </div>
          <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed">
            {ctx.weaknesses.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {ctx.claims?.length ? (
        <section>
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Claims to cross-check
          </div>
          <ul className="space-y-2">
            {ctx.claims.map((c, i) => (
              <li key={i} className="rounded-xl border bg-background p-2.5 shadow-sm">
                <p className="text-sm">{c.claim}</p>
                {c.evidence && (
                  <p className="mt-1 text-xs italic text-muted-foreground">“{c.evidence}”</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!ctx.summary && !ctx.claims?.length && (
        <p className="text-muted-foreground">No round 1 data was found for this candidate.</p>
      )}
    </div>
  );
}

function CvTab({
  ctx,
  candidateId,
  candidateName,
}: {
  ctx: Round1Context;
  candidateId?: string | null;
  candidateName?: string | null;
}) {
  // Same viewer as session "Show CV" (PDF / image / markdown via resumeAccess).
  if (candidateId) {
    return (
      <div className="-m-3 flex h-[min(70vh,720px)] min-h-[320px] flex-col overflow-hidden">
        {ctx.skills?.length ? (
          <div className="flex shrink-0 flex-wrap gap-1.5 border-b bg-muted/20 px-3 py-2.5">
            {ctx.skills.map((s) => (
              <span
                key={s}
                className="rounded-md bg-background px-2 py-0.5 text-[11px] font-medium ring-1 ring-border/70"
              >
                {s}
              </span>
            ))}
          </div>
        ) : null}
        <div className="min-h-0 flex-1">
          <CvViewerPanel
            key={candidateId}
            candidateId={candidateId}
            candidateName={candidateName}
            showClose={false}
          />
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      {ctx.skills?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {ctx.skills.map((s) => (
            <span
              key={s}
              className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium"
            >
              {s}
            </span>
          ))}
        </div>
      ) : null}
      {ctx.resumeMarkdown ? (
        <pre className="whitespace-pre-wrap rounded-xl border bg-muted/20 p-3 font-sans text-xs leading-relaxed">
          {ctx.resumeMarkdown}
        </pre>
      ) : (
        <p className="rounded-xl border border-dashed p-5 text-center text-muted-foreground">
          No CV on file for this candidate.
        </p>
      )}
    </div>
  );
}

function CompareTab({ live }: { live: LiveData | undefined }) {
  const contradictions = (live?.flags ?? []).filter(
    (f) => f.kind === "contradiction" || f.kind === "possible_assistance",
  );
  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Round 2 vs Round 1 — signals to probe, not verdicts.
      </p>
      <section className="rounded-xl border bg-muted/20 p-3">
        <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Speaking style
        </div>
        <StyleTable r1={live?.style.round1 ?? null} r2={live?.style.round2 ?? null} />
        {live?.style.notes.map((n, i) => (
          <p key={i} className="mt-2 text-xs text-muted-foreground">
            {n}
          </p>
        ))}
      </section>
      <section className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Answer consistency
        </div>
        {contradictions.length ? (
          contradictions.map((f, i) => <FlagCard key={i} flag={f} />)
        ) : (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
            No contradictions with round 1 so far.
          </p>
        )}
      </section>
    </div>
  );
}

function NotesTab({ roundTwoId, live }: { roundTwoId: string; live: LiveData | undefined }) {
  const utils = trpc.useUtils();
  const { toast } = useToast();
  const [body, setBody] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [kind, setKind] = useState<"note" | "chat">("note");
  const add = trpc.roundTwo.addNote.useMutation({
    onSuccess: () => {
      setBody("");
      void utils.roundTwo.live.invalidate({ id: roundTwoId });
    },
    onError: (err) => toast({ title: "Couldn't save", description: err.message, variant: "destructive" }),
  });
  const items = (live?.notes ?? []).filter((n) => n.kind === kind);
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex gap-1 rounded-lg bg-muted/40 p-0.5">
        {(["note", "chat"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            className={cn(
              "flex-1 rounded-md px-2 py-1.5 text-xs transition-colors",
              kind === k ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {k === "note" ? "Notes" : "Panel chat"}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-2">
        {items.length === 0 && (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
            {kind === "note"
              ? "Timestamped notes feed the copilot and final report."
              : "Private panel chat — candidate never sees it."}
          </p>
        )}
        {items.map((n) => (
          <div key={n.id as string} className="rounded-xl border bg-background p-2.5 text-sm shadow-sm">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <span className="font-semibold text-foreground/80">
                {(n.authorName as string) || "Panel"}
              </span>
              {n.offsetMs != null && (
                <span className="tabular-nums">{formatOffset(n.offsetMs as number)}</span>
              )}
              {n.visibility === "private" && (
                <span className="inline-flex items-center gap-0.5">
                  <Lock className="h-2.5 w-2.5" aria-hidden /> only you
                </span>
              )}
            </div>
            <p className="whitespace-pre-wrap leading-relaxed">{n.body as string}</p>
          </div>
        ))}
      </div>
      <div className="sticky bottom-0 space-y-1.5 border-t bg-card/95 pt-2 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && body.trim()) {
              e.preventDefault();
              add.mutate({
                id: roundTwoId,
                body: body.trim(),
                visibility: isPrivate ? "private" : "shared",
                kind,
              });
            }
          }}
          rows={2}
          className="text-sm"
          placeholder={
            kind === "note"
              ? "Observation, e.g. 'Hesitated on scaling'"
              : "Message the panel"
          }
        />
        <div className="flex items-center justify-between">
          {kind === "note" ? (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Checkbox checked={isPrivate} onCheckedChange={(v) => setPrivate(v === true)} /> Private
            </label>
          ) : (
            <span />
          )}
          <Button
            size="sm"
            disabled={!body.trim() || add.isLoading}
            onClick={() =>
              add.mutate({
                id: roundTwoId,
                body: body.trim(),
                visibility: isPrivate ? "private" : "shared",
                kind,
              })
            }
          >
            {kind === "note" ? "Add note" : "Send"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ScorecardTab({
  roundTwoId,
  initial,
  aiScores = null,
}: {
  roundTwoId: string;
  initial: Record<string, unknown> | null;
  /** Live AI suggestions; shown next to each criterion, applied only when the panelist clicks. */
  aiScores?: LiveScores | null;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [scores, setScores] = useState<Record<string, number>>(() => (initial?.scores as Record<string, number>) ?? {});
  const [rec, setRec] = useState<Recommendation | null>(() => (initial?.recommendation as Recommendation | null) ?? null);
  const [comments, setComments] = useState<string>(() => (initial?.comments as string) ?? "");
  const [overall, setOverall] = useState<number | null>(() => (initial?.overallRating as number | null) ?? null);
  const [strengths, setStrengths] = useState<string>(() => (initial?.strengths as string) ?? "");
  const [concerns, setConcerns] = useState<string>(() => (initial?.concerns as string) ?? "");
  const payload = { id: roundTwoId, scores, recommendation: rec, comments, overallRating: overall, strengths, concerns };
  const submitted = !!initial?.submittedAt;
  const save = trpc.roundTwo.saveScorecard.useMutation({
    onSuccess: (_, v) => {
      toast({ title: v.submit ? "Scorecard submitted" : "Draft saved" });
      void utils.roundTwo.get.invalidate({ id: roundTwoId });
    },
    onError: (err) => toast({ title: "Couldn't save", description: err.message, variant: "destructive" }),
  });
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Score independently. Other panelists&apos; scorecards stay hidden until you submit yours.
      </p>
      {RUBRIC.map((r) => {
        const ai = aiScores?.scores.find((c) => c.criterion === r);
        return (
        <div key={r}>
          <div className="mb-1 flex items-center gap-2 text-xs font-medium">
            <span>{r}</span>
            {ai?.score != null && (
              <button
                type="button"
                title={ai.reason || "AI suggestion from the live transcript"}
                onClick={() => setScores({ ...scores, [r]: ai.score as number })}
                className={cn(
                  "rounded-full border border-dashed px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground hover:bg-muted",
                  scores[r] === ai.score && "border-primary/50 text-primary",
                )}
              >
                AI suggests {ai.score}
                {scores[r] == null ? " · use" : ""}
              </button>
            )}
          </div>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setScores({ ...scores, [r]: n })}
                className={cn(
                  "h-8 w-8 rounded-md border text-sm",
                  scores[r] === n ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        );
      })}
      <div>
        <div className="mb-1 text-xs font-medium">Overall rating</div>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-label={`${n} of 5`} onClick={() => setOverall(n)} className="rounded p-0.5 hover:bg-muted">
              <Star className={cn("h-6 w-6", overall != null && n <= overall ? "fill-amber-400 text-amber-400" : "text-muted-foreground")} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 text-xs font-medium">Recommendation</div>
        <div className="grid grid-cols-3 gap-1">
          {RECOMMENDATIONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRec(r)}
              className={cn("rounded-md border px-1.5 py-1 text-xs", rec === r ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
            >
              {RECOMMENDATION_LABELS[r]}
            </button>
          ))}
        </div>
      </div>
      <Textarea value={strengths} onChange={(e) => setStrengths(e.target.value)} rows={3} maxLength={3000} placeholder="Strengths" className="text-sm" />
      <Textarea value={concerns} onChange={(e) => setConcerns(e.target.value)} rows={3} maxLength={3000} placeholder="Concerns" className="text-sm" />
      <Textarea value={comments} onChange={(e) => setComments(e.target.value)} rows={4} placeholder="Notes" className="text-sm" />
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={save.isLoading} onClick={() => save.mutate({ ...payload, submit: false })}>
          Save draft
        </Button>
        <Button size="sm" disabled={save.isLoading || !rec} onClick={() => save.mutate({ ...payload, submit: true })}>
          {submitted ? "Update submission" : "Submit"}
        </Button>
      </div>
    </div>
  );
}
