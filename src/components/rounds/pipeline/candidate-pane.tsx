"use client";

import { CreateRoundTwoSheet } from "@/components/round-two/create-round-two-sheet";
import { RecommendationBadge } from "@/components/round-two/status-badge";
import { AiRoundEditor } from "@/components/rounds/ai-round-editor";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRefreshRounds } from "@/hooks/use-refresh-rounds";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { Bot, ChevronLeft, Loader2, Sparkles, Users, Video } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DecisionActions } from "./decision-actions";
import { FinalApprovalButton } from "@/components/rounds/final-approval-button";
import { finalApprovalEligibility } from "@/lib/rounds/final-approval";

import { StateLabel, scoreText, type PipelineCandidate } from "./parts";
import { RoundTimeline } from "./round-timeline";

type View = { kind: "overview" } | { kind: "ai"; roundId: string | null };

/** One candidate: where they stand, the next step, every round, and the cross-round summary. */
export function CandidatePane({
  candidate,
  canManage,
  onBack,
}: {
  candidate: PipelineCandidate;
  canManage: boolean;
  onBack: () => void;
}) {
  const { toast } = useToast();
  const refreshRounds = useRefreshRounds();
  const [view, setView] = useState<View>({ kind: "overview" });
  const [manualOpen, setManualOpen] = useState(false);

  const q = trpc.rounds.timeline.useQuery(
    { candidateId: candidate.id },
    { refetchInterval: (d) => (d?.rounds.some((r) => r.status === "in_progress" || r.status === "invited" || r.status === "scheduled" || r.reportStatus === "pending" || r.reportStatus === "generating") ? 15_000 : false) },
  );
  const refresh = () => {
    refreshRounds();
  };
  const summarise = trpc.rounds.generateSummary.useMutation({
    onSuccess: refresh,
    onError: (err) => toast({ title: "Couldn't summarise", description: err.message, variant: "destructive" }),
  });
  const remove = trpc.rounds.cancelAi.useMutation({
    onSuccess: refresh,
    onError: (err) => toast({ title: "Couldn't remove the round", description: err.message, variant: "destructive" }),
  });
  const dismiss = trpc.roundTwo.dismissFromWatchlist.useMutation({
    onSuccess: () => {
      refresh();
      onBack();
    },
    onError: (err) => toast({ title: "Couldn't remove", description: err.message, variant: "destructive" }),
  });

  const data = q.data;
  const latest = data?.rounds[data.rounds.length - 1];
  const finishedNext = (data?.rounds ?? []).filter((r) => r.roundNumber >= 2 && (r.status === "completed" || r.status === "ended")).length;
  const n = candidate.nextRoundNumber;
  const manage = canManage && (data?.canManage ?? canManage);

  const header = (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-2 border-b px-5 py-4">
      <Button variant="ghost" size="sm" className="-ml-2 lg:hidden" onClick={onBack}>
        <ChevronLeft className="h-4 w-4" /> All candidates
      </Button>
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="truncate text-xl font-semibold">{candidate.name}</h2>
        <p className="mt-0.5 truncate text-sm text-muted-foreground">{candidate.interviewTitle}</p>
        <div className="mt-2">
          <StateLabel state={candidate.state} label={candidate.label} className="text-sm" />
        </div>
      </div>
      <dl className="flex items-baseline gap-5 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Round 1</dt>
          <dd className="tabular-nums font-medium">{scoreText(candidate.round1Score)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Combined</dt>
          <dd className="tabular-nums font-medium">{scoreText(candidate.combinedScore)}</dd>
        </div>
      </dl>
    </div>
  );

  if (view.kind === "ai") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <AiRoundEditor
          className="min-h-0 flex-1"
          candidateId={candidate.id}
          candidateName={candidate.name}
          roundId={view.roundId}
          onClose={() => {
            setView({ kind: "overview" });
            refresh();
          }}
          header={({ roundNumber }) => (
            <div className="flex items-center gap-2 border-b px-5 py-3">
              <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setView({ kind: "overview" })}>
                <ChevronLeft className="h-4 w-4" /> Back
              </Button>
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold">
                  AI round{roundNumber ? ` ${roundNumber}` : ""} · {candidate.name}
                </h2>
                <p className="text-xs text-muted-foreground">The candidate takes this with the AI interviewer. The AI sees every earlier round.</p>
              </div>
            </div>
          )}
        />
      </div>
    );
  }

  const decisionRound = latest && latest.roundNumber >= 2 && latest.id ? latest : null;
  const showDecision = !!decisionRound && ["decide", "report", "hold", "rejected"].includes(candidate.state);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {/* Next step */}
        <section aria-label="Next step" className="space-y-3 rounded-lg border bg-muted/30 p-4">
          {candidate.state === "live" && decisionRound?.roundTwoId && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm">The live panel interview is happening now.</p>
              <Button asChild>
                <Link href={`/r2/${decisionRound.roundTwoId}/room`}>
                  <Video className="h-4 w-4" /> Join room
                </Link>
              </Button>
            </div>
          )}

          {showDecision && decisionRound && (
            <>
              {candidate.state === "decide" && <p className="text-sm font-medium">Review round {decisionRound.roundNumber}, then decide.</p>}
              {candidate.state === "report" && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  {decisionRound.reportStatus === "failed" ? (
                    "The report failed to generate. Open the interview to retry it."
                  ) : (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> The report is being written. This updates by itself, and you can decide now.
                    </>
                  )}
                </p>
              )}
              {candidate.state === "hold" && <p className="text-sm text-muted-foreground">On hold. No new round can be added until you resume or approve.</p>}
              {manage ? (
                <DecisionActions
                  roundId={decisionRound.id as string}
                  roundNumber={decisionRound.roundNumber}
                  decision={decisionRound.decision}
                  reason={decisionRound.decisionReason}
                  notified={!!decisionRound.decisionNotifiedAt}
                  canDecide={decisionRound.status === "completed" || decisionRound.status === "ended"}
                />
              ) : (
                <p className="text-xs text-muted-foreground">You can view this round. Deciding needs the &quot;Manage next rounds&quot; permission.</p>
              )}
            </>
          )}

          {candidate.state === "draft" && latest?.id && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm">Round {latest.roundNumber} is a draft. Finish it to invite the candidate.</p>
              {manage && (
                <Button onClick={() => (latest.kind === "ai" ? setView({ kind: "ai", roundId: latest.id }) : setManualOpen(true))}>Continue draft</Button>
              )}
            </div>
          )}

          {candidate.state === "stalled" && latest?.id && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm">The candidate left round {latest.roundNumber} before finishing. Remove it to try again.</p>
              {manage && (
                <Button variant="outline" disabled={remove.isLoading} onClick={() => remove.mutate({ roundId: latest.id as string })}>
                  Remove round {latest.roundNumber}
                </Button>
              )}
            </div>
          )}

          {candidate.state === "in_progress" && <p className="text-sm text-muted-foreground">{candidate.label}. Nothing to do until it finishes.</p>}

          {/* Final round approved: offer the final-approval message (never sent automatically). */}
          {manage && decisionRound && data && finalApprovalEligibility(data.rounds, decisionRound.roundNumber).ok && (
            <FinalApprovalButton
              roundId={decisionRound.id as string}
              roundNumber={decisionRound.roundNumber}
              rounds={data.rounds}
              notifiedAt={decisionRound.decisionNotifiedAt}
              candidateName={candidate.name}
            />
          )}

          {candidate.state === "ready" && (
            <div className="space-y-3">
              <p className="text-sm font-medium">
                {candidate.nextRoundNumber === (latest?.roundNumber ?? 1) ? `Reschedule round ${n}` : `Add round ${n}`}
              </p>
              {manage ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setManualOpen(true)}
                    className="flex items-start gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Users className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span>
                      <span className="block text-sm font-medium">Manual: live panel</span>
                      <span className="block text-xs text-muted-foreground">Your team interviews live. AI suggests questions.</span>
                    </span>
                  </button>
                  {candidate.canAdd && (
                    <button
                      type="button"
                      onClick={() => setView({ kind: "ai", roundId: null })}
                      className="flex items-start gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Bot className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span>
                        <span className="block text-sm font-medium">AI interview</span>
                        <span className="block text-xs text-muted-foreground">The candidate talks to the AI. You set the questions.</span>
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Adding rounds needs the &quot;Manage next rounds&quot; permission.</p>
              )}
            </div>
          )}
        </section>

        {/* Rounds */}
        <section aria-label="Rounds" className="space-y-2">
          <h3 className="text-sm font-semibold">Rounds</h3>
          {q.isLoading || !data ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : (
            <RoundTimeline
              timeline={data}
              canManage={manage}
              onContinueAiDraft={(roundId) => setView({ kind: "ai", roundId })}
              onContinueManualDraft={() => setManualOpen(true)}
            />
          )}
        </section>

        {/* Across rounds */}
        {data && (data.summary || (manage && finishedNext > 0)) && (
          <section aria-label="Across all rounds" className="space-y-2 rounded-lg border p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">Across all rounds</h3>
              {data.summary && <RecommendationBadge value={data.summary.recommendation} />}
              {data.summary?.stale && <span className="text-xs text-amber-700 dark:text-amber-400">out of date</span>}
              {manage && finishedNext > 0 && (
                <Button size="sm" variant="ghost" className="ml-auto" disabled={summarise.isLoading} onClick={() => summarise.mutate({ candidateId: candidate.id })}>
                  {summarise.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  {data.summary ? "Regenerate" : "Summarise"}
                </Button>
              )}
            </div>
            {data.summary?.text && <p className="max-w-[72ch] text-muted-foreground">{data.summary.text}</p>}
            {data.summary && (data.summary.strengths.length > 0 || data.summary.concerns.length > 0) && (
              <div className="grid gap-3 text-xs sm:grid-cols-2">
                {data.summary.strengths.length > 0 && (
                  <p>
                    <span className="font-medium">Strengths:</span> {data.summary.strengths.join("; ")}
                  </p>
                )}
                {data.summary.concerns.length > 0 && (
                  <p>
                    <span className="font-medium">Concerns:</span> {data.summary.concerns.join("; ")}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {manage && !candidate.latest && (
          <div className="pt-1">
            <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={dismiss.isLoading} onClick={() => dismiss.mutate({ candidateId: candidate.id })}>
              Remove from this list
            </Button>
          </div>
        )}
      </div>

      {manualOpen && (
      <CreateRoundTwoSheet
        open

        onOpenChange={(o) => {
          if (o) return;
          setManualOpen(false);
          refresh();
        }}
        candidateId={candidate.id}
        sessionId={candidate.sessionId ?? undefined}
        candidateName={candidate.name}
      />
      )}
    </div>
  );
}
