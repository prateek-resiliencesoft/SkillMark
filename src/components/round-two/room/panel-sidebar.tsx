"use client";

import { ReasoningTimeline } from "@/components/ai/reasoning-timeline";
import { CATEGORY_LABELS } from "@/components/round-two/plan-editor";
import { StyleTable } from "@/components/round-two/report-view";
import { CvViewerPanel } from "@/components/session/cv-viewer-panel";
import { RoundTwoScorecard, type AiRubric, type ScorecardLayout } from "@/components/round-two/scorecard-panel";
import { sanitizeRubricScores, scorecardProgress } from "@/lib/round-two/scorecard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  RECOMMENDATION_LABELS,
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
  ClipboardList,
  FileText,
  Gauge,
  ListChecks,
  Loader2,
  Lock,
  MessageSquareText,
  MessagesSquare,
  NotebookPen,
  RefreshCw,
  Scale,
  Send,
  Sparkles,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ElementType, type ReactNode } from "react";

const TABS: { id: string; label: string; icon: ElementType; group: "assist" | "brief" | "live" | "decide" }[] = [
  { id: "copilot", label: "Copilot", icon: Sparkles, group: "assist" },
  { id: "plan", label: "Plan", icon: ListChecks, group: "brief" },
  { id: "round1", label: "Round 1", icon: ClipboardList, group: "brief" },
  { id: "cv", label: "CV", icon: FileText, group: "brief" },
  { id: "transcript", label: "Transcript", icon: MessageSquareText, group: "live" },
  { id: "chat", label: "Chat", icon: MessagesSquare, group: "live" },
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
  const chatCount = useMemo(
    () => (live?.notes ?? []).filter((n) => n.kind === "chat").length,
    [live?.notes],
  );
  const lastChatCount = useRef<number | null>(null);
  const [newChats, setNewChats] = useState(0);

  useEffect(() => {
    const n = live?.flags.length ?? 0;
    if (n > lastFlagCount.current && tab !== "copilot" && tab !== "compare") setNewFlags(n - lastFlagCount.current);
    lastFlagCount.current = n;
  }, [live?.flags.length, tab]);

  useEffect(() => {
    if (lastChatCount.current === null) {
      lastChatCount.current = chatCount;
      return;
    }
    if (chatCount > lastChatCount.current && tab !== "chat") {
      setNewChats((prev) => prev + (chatCount - lastChatCount.current!));
    }
    lastChatCount.current = chatCount;
  }, [chatCount, tab]);

  const visibleTabs = TABS.filter((t) => t.id !== "score" || myRole !== "observer");
  const canScore = myRole !== "observer";
  const myProgress = scorecardProgress({
    scores: sanitizeRubricScores(myScorecard?.scores),
    recommendation: (myScorecard?.recommendation as Recommendation | null) ?? null,
  });
  const scoreNeedsWork = canScore && !myScorecard?.submittedAt && !myProgress.complete;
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
                if (t.id === "chat") setNewChats(0);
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
              {t.id === "chat" && newChats > 0 && (
                <span
                  className="absolute -right-0.5 -top-0.5 rounded-full bg-primary px-1 text-[8px] font-semibold leading-[14px] text-primary-foreground"
                  aria-label={`${newChats} unread panel chat message${newChats === 1 ? "" : "s"}`}
                >
                  {newChats > 9 ? "9+" : newChats}
                </span>
              )}
              {t.id === "score" && scoreNeedsWork && (
                <span
                  className="absolute -right-0.5 -top-0.5 rounded-full bg-primary px-1 text-[8px] font-semibold leading-[14px] text-primary-foreground"
                  aria-label={`${myProgress.scored} of ${myProgress.total} criteria marked`}
                >
                  {myProgress.scored}/{myProgress.total}
                </span>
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
              {active.id === "chat" && "Private panel chat · candidate never sees it"}
              {active.id === "notes" && "Timestamped panel notes"}
              {active.id === "compare" && "Round 1 ↔ Round 2 signals"}
              {active.id === "score" && "Your marks beside the AI analysis · goes into the report"}
            </p>
          </div>
        </div>
        <div className={cn("min-h-0 flex-1", tab === "copilot" ? "flex flex-col" : "overflow-y-auto p-3")}>
          {tab === "copilot" && (
            <CopilotTab
              roundTwoId={roundTwoId}
              live={live}
              plan={plan}
              onOpenScore={canScore ? () => setTab("score") : undefined}
              scoreProgress={canScore && !myScorecard?.submittedAt ? myProgress : null}
            />
          )}
          {tab === "plan" && <PlanTab roundTwoId={roundTwoId} plan={plan} covered={live?.coveredQuestionIds ?? []} />}
          {tab === "transcript" && <TranscriptTab live={live} />}
          {tab === "chat" && <PanelEntryTab roundTwoId={roundTwoId} live={live} kind="chat" />}
          {tab === "round1" && <Round1Tab ctx={round1} />}
          {tab === "cv" && (
            <CvTab roundTwoId={roundTwoId} ctx={round1} candidateId={candidateId} candidateName={candidateName} />
          )}
          {tab === "compare" && <CompareTab live={live} />}
          {tab === "notes" && <PanelEntryTab roundTwoId={roundTwoId} live={live} kind="note" />}
          {tab === "score" && (
            <ScorecardTab
              roundTwoId={roundTwoId}
              initial={myScorecard}
              aiScores={live?.liveScores ?? null}
              canRefreshAi={live?.status === "live" && !!live?.liveScoringEnabled}
            />
          )}
        </div>
      </div>
    </div>
  );
}

type CopilotChatItem = LiveData["copilotChat"][number];

function CopilotTab({
  roundTwoId,
  live,
  plan,
  onOpenScore,
  scoreProgress,
}: {
  roundTwoId: string;
  live: LiveData | undefined;
  plan: QuestionPlanItem[];
  onOpenScore?: () => void;
  scoreProgress?: ReturnType<typeof scorecardProgress> | null;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [ask, setAsk] = useState("");
  /** The question being answered, shown in the chat straight away. */
  const [pending, setPending] = useState<string | null>(null);
  const mutation = trpc.roundTwo.askCopilot.useMutation({
    // Wait for the refetch so the answer is on screen before the pending bubble goes.
    onSuccess: () => utils.roundTwo.live.invalidate({ id: roundTwoId }),
    onError: (err, vars) => {
      if (vars.text) setAsk((v) => v || vars.text!);
      toast({ title: "Copilot", description: err.message, variant: "destructive" });
    },
    onSettled: () => setPending(null),
  });
  const send = (text?: string) => {
    if (mutation.isLoading) return;
    if (text) {
      setPending(text);
      setAsk("");
    }
    mutation.mutate({ id: roundTwoId, text });
  };

  const latest = live?.copilot[0];
  const chat: CopilotChatItem[] = live?.copilotChat ?? [];
  // The newest automatic run (not an answer to a question) sits at the end of the chat.
  const auto = latest && !latest.ask ? latest : null;
  const planText = useMemo(() => new Map(plan.map((q) => [q.id, q.text])), [plan]);
  const recentFlags = (live?.flags ?? []).slice(0, 6);
  const heard = live?.transcript.length ?? 0;

  const scroller = useRef<HTMLDivElement>(null);
  /** Follow new messages only while the reader is at the bottom (not while re-reading old ones). */
  const stick = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.length, auto?.id, pending]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <details className="shrink-0 border-b text-xs">
        <summary className="cursor-pointer px-3 py-2 font-medium text-muted-foreground">
          Summary, scores &amp; signals{recentFlags.length ? ` · ${recentFlags.length}` : ""}
        </summary>
        <div className="max-h-[35vh] space-y-3 overflow-y-auto px-3 pb-3">
          {live?.liveSummary ? (
            <p className="whitespace-pre-wrap rounded-lg border bg-muted/40 p-2.5 leading-relaxed">{live.liveSummary}</p>
          ) : null}
          {onOpenScore && (
            <button
              type="button"
              onClick={onOpenScore}
              className="flex w-full items-center gap-2.5 rounded-xl border bg-card p-2.5 text-left shadow-sm transition-colors hover:bg-muted/60"
            >
              <Star className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Mark the candidate with the AI analysis</span>
                <span className="text-muted-foreground">
                  {scoreProgress
                    ? `${scoreProgress.scored}/${scoreProgress.total} criteria marked${scoreProgress.hasRecommendation ? "" : " · no recommendation yet"}`
                    : "Your scorecard is submitted · open to review"}
                </span>
              </span>
              <span className="text-primary">Open Score →</span>
            </button>
          )}
          <LiveScoresCard roundTwoId={roundTwoId} live={live} />
          {recentFlags.map((f, i) => (
            <FlagCard key={i} flag={f} />
          ))}
        </div>
      </details>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3"
        aria-live="polite"
      >
        {!chat.length && !auto && !pending && (
          <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
            {heard
              ? "Ask anything about this candidate, or press the sparkle button for next questions."
              : "Ask anything about this candidate. Suggestions also appear here once the live transcript starts."}
          </div>
        )}

        {chat.map((m) => (
          <div key={m.id} className="space-y-2">
            {m.ask && <AskBubble text={m.ask.text} by={m.ask.by} />}
            <AiBubble>
              {m.answer ? (
                <p className="whitespace-pre-wrap text-sm leading-relaxed">{m.answer}</p>
              ) : (
                <SuggestionList suggestions={m.suggestions} planText={planText} />
              )}
              {m.answer && m.suggestions.length > 0 && (
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer text-muted-foreground">
                    Suggested questions ({m.suggestions.length})
                  </summary>
                  <div className="mt-2">
                    <SuggestionList suggestions={m.suggestions} planText={planText} />
                  </div>
                </details>
              )}
            </AiBubble>
          </div>
        ))}

        {auto && (
          <AiBubble>
            {auto.answerCheck && (
              <div className="mb-3 space-y-1.5 text-xs leading-relaxed">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ListChecks className="h-3.5 w-3.5 text-primary" aria-hidden />
                  How they answered
                </div>
                <p>
                  <span className="font-medium text-muted-foreground">You asked </span>
                  {auto.answerCheck.question}
                </p>
                <p>
                  <span className="font-medium text-muted-foreground">They replied </span>
                  {auto.answerCheck.answerSummary}
                </p>
                {auto.answerCheck.keyPoints.length > 0 && (
                  <p>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">Covered: </span>
                    {auto.answerCheck.keyPoints.join(" · ")}
                  </p>
                )}
                {auto.answerCheck.gaps.length > 0 && (
                  <p>
                    <span className="font-medium text-amber-700 dark:text-amber-400">Still missing: </span>
                    {auto.answerCheck.gaps.join(" · ")}
                  </p>
                )}
              </div>
            )}
            <SuggestionList suggestions={auto.suggestions} planText={planText} />
            {!!auto.steps?.length && (
              <div className="mt-2">
                <ReasoningTimeline steps={auto.steps} title="How the copilot got here" collapsible defaultOpen={false} />
              </div>
            )}
          </AiBubble>
        )}

        {pending && <AskBubble text={pending} />}
        {mutation.isLoading && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Thinking…
          </div>
        )}

        {live?.aiError && !mutation.isLoading && (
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
      </div>

      <div className="flex shrink-0 items-end gap-2 border-t p-3">
        <Button
          size="icon"
          variant="outline"
          className="h-10 w-10 shrink-0"
          onClick={() => {
            stick.current = true;
            send();
          }}
          disabled={mutation.isLoading}
          aria-label="Suggest next questions"
          title="Suggest next questions"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
        </Button>
        <Textarea
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (ask.trim()) {
                stick.current = true;
                send(ask.trim());
              }
            }
          }}
          rows={1}
          className="max-h-32 min-h-[2.5rem] text-sm"
          placeholder="Ask AI…"
        />
        <Button
          size="icon"
          className="h-10 w-10 shrink-0"
          onClick={() => {
            stick.current = true;
            send(ask.trim());
          }}
          disabled={mutation.isLoading || !ask.trim()}
          aria-label="Ask copilot"
          title="Ask"
        >
          <Send className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** A panelist's question, on the right. */
function AskBubble({ text, by }: { text: string; by?: string }) {
  return (
    <div className="flex flex-col items-end">
      {by && <span className="mb-0.5 text-[10px] text-muted-foreground">{by}</span>}
      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground">
        {text}
      </div>
    </div>
  );
}

/** The copilot's reply, on the left. */
function AiBubble({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <Sparkles className="mt-2 h-4 w-4 shrink-0 text-primary" aria-label="Copilot" />
      <div className="min-w-0 max-w-[92%] break-words rounded-2xl rounded-tl-sm border bg-background p-3 shadow-sm">
        {children}
      </div>
    </div>
  );
}

function SuggestionList({ suggestions, planText }: { suggestions: CopilotSuggestion[]; planText: Map<string, string> }) {
  if (!suggestions.length) return <p className="text-xs text-muted-foreground">No new questions to suggest.</p>;
  return (
    <ol className="space-y-2.5">
      {suggestions.map((s, i) => (
        <li key={i}>
          <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", SUGGESTION_STYLE[s.type])}>
            {s.type.replace("_", " ")}
          </span>
          <p className="mt-1 text-sm font-medium leading-snug">{s.question}</p>
          {s.reason && <p className="mt-0.5 text-xs text-muted-foreground">{s.reason}</p>}
          {s.planId && planText.get(s.planId) && (
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">From plan: {planText.get(s.planId)}</p>
          )}
        </li>
      ))}
    </ol>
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
                {isCandidate ? "Candidate" : (s.speakerName as string) || "Panelist"}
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
  roundTwoId,
  ctx,
  candidateId,
  candidateName,
}: {
  roundTwoId: string;
  ctx: Round1Context;
  candidateId?: string | null;
  candidateName?: string | null;
}) {
  // Same viewer as session "Show CV" (PDF / image / markdown via roundTwo.candidateCv so outside panelists can view it too).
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
            roundTwoId={roundTwoId}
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

function PanelEntryTab({
  roundTwoId,
  live,
  kind,
}: {
  roundTwoId: string;
  live: LiveData | undefined;
  kind: "note" | "chat";
}) {
  const utils = trpc.useUtils();
  const { toast } = useToast();
  const [body, setBody] = useState("");
  const [noteScope, setNoteScope] = useState<"private" | "shared">("private");
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const add = trpc.roundTwo.addNote.useMutation({
    onSuccess: () => {
      setBody("");
      void utils.roundTwo.live.invalidate({ id: roundTwoId });
    },
    onError: (err) => toast({ title: kind === "chat" ? "Couldn't send" : "Couldn't save", description: err.message, variant: "destructive" }),
  });
  const items = (live?.notes ?? []).filter(
    (n) => n.kind === kind && (kind === "chat" || (n.visibility ?? "shared") === noteScope),
  );
  useEffect(() => {
    if (kind === "chat") bottomRef.current?.scrollIntoView({ block: "end" });
  }, [kind, items.length]);

  const submit = () => {
    if (!body.trim() || add.isLoading) return;
    add.mutate({
      id: roundTwoId,
      body: body.trim(),
      visibility: kind === "chat" ? "shared" : noteScope,
      kind,
    });
  };

  return (
    <div className="flex h-full flex-col gap-3">
      {kind === "note" && (
        <div className="flex gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Note scope">
          {(
            [
              ["private", "My notes"],
              ["shared", "Shared notes"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={noteScope === value}
              onClick={() => setNoteScope(value)}
              className={cn(
                "flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
                noteScope === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 space-y-2">
        {items.length === 0 && (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
            {kind === "note"
              ? noteScope === "private"
                ? "Your private notes. Only you can see these."
                : "Shared panel notes feed the copilot and final report."
              : "Chat privately with other interviewers during the call. Candidate never sees this."}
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
        <div ref={bottomRef} />
      </div>
      <div className="sticky bottom-0 space-y-1.5 border-t bg-card/95 pt-2 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && body.trim()) {
              e.preventDefault();
              submit();
            }
          }}
          rows={2}
          className="text-sm"
          placeholder={
            kind === "note"
              ? noteScope === "private"
                ? "Private note (only visible to you)…"
                : "Shared observation, e.g. 'Hesitated on scaling'…"
              : "Message the panel…"
          }
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">
            {kind === "note" ? (noteScope === "private" ? "Only you" : "Visible to panel & report") : "Panel only"}
          </span>
          <Button size="sm" disabled={!body.trim() || add.isLoading} onClick={submit}>
            {kind === "note" ? "Add note" : "Send"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Score tab: interviewer marks per criterion beside the AI analysis (see scorecard-panel.tsx). */
export function ScorecardTab({
  roundTwoId,
  initial,
  aiScores = null,
  layout = "stacked",
  canRefreshAi = false,
}: {
  roundTwoId: string;
  initial: Record<string, unknown> | null;
  /** Live AI suggestions; shown next to each criterion, applied only when the panelist clicks. */
  aiScores?: AiRubric;
  layout?: ScorecardLayout;
  canRefreshAi?: boolean;
}) {
  return <RoundTwoScorecard roundTwoId={roundTwoId} initial={initial} aiScores={aiScores} layout={layout} canRefreshAi={canRefreshAi} />;
}
