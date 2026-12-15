"use client";

import { CopyField, CreateRoundTwoSheet } from "@/components/round-two/create-round-two-sheet";
import { RecommendationBadge } from "@/components/round-two/status-badge";
import { AiRoundSheet } from "@/components/rounds/ai-round-sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { decisionLockReason, roundLabel, type RoundDecision, type RoundKind, type RoundStatus } from "@/lib/rounds/model";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Bot, Loader2, Plus, Sparkles, Users, Video } from "lucide-react";
import Link from "next/link";
import { DecisionActions } from "@/components/rounds/pipeline/decision-actions";
import { FinalApprovalButton } from "@/components/rounds/final-approval-button";

import { DraftActions } from "@/components/session/next-round-view";
import { useRefreshRounds } from "@/hooks/use-refresh-rounds";
import { roundsNeedPolling } from "@/lib/rounds/session-rounds";
import { useState } from "react";

const STATUS: Record<RoundStatus, { label: string; className: string }> = {
  draft: { label: "Draft", className: "border-muted-foreground/40 text-muted-foreground" },
  invited: { label: "Invited", className: "border-blue-600 text-blue-700 dark:text-blue-400" },
  scheduled: { label: "Scheduled", className: "border-blue-600 text-blue-700 dark:text-blue-400" },
  in_progress: { label: "In progress", className: "border-red-600 text-red-700 dark:text-red-400" },
  completed: { label: "Completed", className: "border-green-600 text-green-700 dark:text-green-400" },
  ended: { label: "Ended", className: "border-green-600 text-green-700 dark:text-green-400" },
  cancelled: { label: "Cancelled", className: "border-muted-foreground/40 text-muted-foreground" },
  expired: { label: "Link expired", className: "border-amber-600 text-amber-700 dark:text-amber-400" },
  no_show: { label: "No-show", className: "border-amber-600 text-amber-700 dark:text-amber-400" },
};

const DECISION: Record<RoundDecision, { label: string; className: string }> = {
  approved: { label: "Approved", className: "border-green-600 text-green-700 dark:text-green-400" },
  rejected: { label: "Rejected", className: "border-red-600 text-red-700 dark:text-red-400" },
  hold: { label: "On hold", className: "border-amber-600 text-amber-700 dark:text-amber-400" },
};

export function RoundStatusBadge({ status }: { status: RoundStatus }) {
  const s = STATUS[status];
  return (
    <Badge variant="outline" className={cn("w-fit", s.className)}>
      {s.label}
    </Badge>
  );
}

export function RoundKindBadge({ roundNumber, kind }: { roundNumber: number; kind: RoundKind }) {
  const Icon = kind === "ai" ? Bot : Users;
  return (
    <Badge variant="secondary" className="w-fit gap-1">
      <Icon className="h-3 w-3" />
      {roundLabel(roundNumber, kind)}
    </Badge>
  );
}

/** Choose Manual (live panel) or AI for the next round, then open the matching planner. */
export function AddNextRoundDialog({
  open,
  onOpenChange,
  candidateId,
  candidateName,
  sessionId,
  roundNumber,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidateId: string;
  candidateName?: string | null;
  sessionId?: string | null;
  roundNumber: number;
}) {
  const [kind, setKind] = useState<RoundKind | null>(null);
  const close = () => {
    setKind(null);
    onOpenChange(false);
  };
  return (
    <>
      <Dialog open={open && kind === null} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add round {roundNumber}</DialogTitle>
            <DialogDescription>{candidateName ? `${candidateName}: ` : ""}who runs this round?</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <button type="button" onClick={() => setKind("manual")} className="flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:border-primary/40">
              <Video className="mt-0.5 h-4 w-4" />
              <span>
                <span className="block text-sm font-medium">Manual: live panel interview</span>
                <span className="block text-xs text-muted-foreground">Your team interviews live. AI suggests questions and assists.</span>
              </span>
            </button>
            <button type="button" onClick={() => setKind("ai")} className="flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:border-primary/40">
              <Bot className="mt-0.5 h-4 w-4" />
              <span>
                <span className="block text-sm font-medium">AI interview</span>
                <span className="block text-xs text-muted-foreground">The candidate talks to the AI interviewer. You choose the questions.</span>
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <CreateRoundTwoSheet open={open && kind === "manual"} onOpenChange={(o) => !o && close()} candidateId={candidateId} sessionId={sessionId ?? undefined} candidateName={candidateName} />
      <AiRoundSheet open={open && kind === "ai"} onOpenChange={(o) => !o && close()} candidateId={candidateId} candidateName={candidateName} />
    </>
  );
}

/** All rounds of one candidate: scores, decisions, links, add next round, cross-round summary. */
export function NextRoundsPanel({
  candidateId,
  candidateName,
  showDecisions = true,
  onOpenRound,
}: {
  candidateId: string;
  candidateName?: string | null;
  /** The session screen decides in its rail, so it only lists the rounds here. */
  showDecisions?: boolean;
  /** Open a round in place (session screen tabs) instead of following its link. */
  onOpenRound?: (roundNumber: number) => void;
}) {
  const refresh = useRefreshRounds();
  const q = trpc.rounds.timeline.useQuery(
    { candidateId },
    { refetchInterval: (d) => (d && roundsNeedPolling(d.rounds) ? 20_000 : false) },
  );
  const { toast } = useToast();
  const [add, setAdd] = useState<number | null>(null);
  const [resume, setResume] = useState<string | null>(null);
  const [resumeManual, setResumeManual] = useState<string | null>(null);

  const onError = (title: string) => (err: { message: string }) => (toast({ title, description: err.message, variant: "destructive" }), refresh());
  const extend = trpc.rounds.extendAiInvite.useMutation({ onSuccess: refresh, onError: onError("Couldn't extend the link") });
  const remove = trpc.rounds.cancelAi.useMutation({ onSuccess: refresh, onError: onError("Couldn't remove the round") });
  const summarise = trpc.rounds.generateSummary.useMutation({ onSuccess: refresh, onError: onError("Couldn't summarise") });

  // Sheets stay mounted while the timeline refetches (a new draft flips canAdd), so they never vanish.
  const sheets = (
    <>
      {add != null && (
        <AddNextRoundDialog
          open
          onOpenChange={(o) => {
            if (!o) {
              setAdd(null);
              refresh();
            }
          }}
          candidateId={candidateId}
          candidateName={candidateName}
          sessionId={q.data?.rounds[0]?.sessionId}
          roundNumber={add}
        />
      )}
      <AiRoundSheet
        open={!!resume}
        onOpenChange={(o) => {
          if (!o) {
            setResume(null);
            refresh();
          }
        }}
        candidateId={candidateId}
        candidateName={candidateName}
        roundId={resume}
      />
      <CreateRoundTwoSheet
        open={!!resumeManual}
        onOpenChange={(o) => {
          if (!o) {
            setResumeManual(null);
            refresh();
          }
        }}
        candidateId={candidateId}
        candidateName={candidateName}
        resumeRoundTwoId={resumeManual}
      />
    </>
  );

  if (q.isLoading) return <Skeleton className="h-32 w-full" />;
  if (!q.data) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm" role="alert">
        <span className="text-destructive">Rounds didn&apos;t load{q.error ? `: ${q.error.message}` : "."}</span>
        <Button size="sm" variant="outline" className="h-7" onClick={() => void q.refetch()}>
          Retry
        </Button>
        {sheets}
      </div>
    );
  }
  const { rounds, canManage, canAdd, combinedScore, summary } = q.data;
  const finishedNext = rounds.filter((r) => r.roundNumber >= 2 && (r.status === "completed" || r.status === "ended")).length;
  const latestRejected = rounds[rounds.length - 1]?.decision === "rejected";
  const draftHost = {
    canManage,
    refreshRounds: refresh,
    openPlanner: (req: { kind: string; roundId?: string | null; roundTwoId?: string | null }) => {
      if (req.kind === "ai" && req.roundId) setResume(req.roundId);
      if (req.kind === "manual" && req.roundTwoId) setResumeManual(req.roundTwoId);
    },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Rounds</h3>
        {combinedScore != null && (
          <div className="text-sm">
            Combined score <span className="font-semibold">{combinedScore.toFixed(1)}</span>
            <span className="text-muted-foreground"> / 10</span>
          </div>
        )}
      </div>

      {(summary || (canManage && finishedNext > 0)) && (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Across all rounds</span>
            {summary && <RecommendationBadge value={summary.recommendation} />}
            {summary?.stale && <span className="text-xs text-amber-600">out of date</span>}
            {canManage && finishedNext > 0 && (
              <Button size="sm" variant="ghost" className="ml-auto h-7" disabled={summarise.isLoading} onClick={() => summarise.mutate({ candidateId })}>
                {summarise.isLoading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}
                {summary ? "Regenerate" : "Summarise"}
              </Button>
            )}
          </div>
          {summary?.text && <p className="text-muted-foreground">{summary.text}</p>}
          {summary && (summary.strengths.length > 0 || summary.concerns.length > 0) && (
            <div className="grid gap-2 text-xs sm:grid-cols-2">
              {summary.strengths.length > 0 && <div><span className="font-medium">Strengths:</span> {summary.strengths.join("; ")}</div>}
              {summary.concerns.length > 0 && <div><span className="font-medium">Concerns:</span> {summary.concerns.join("; ")}</div>}
            </div>
          )}
        </div>
      )}

      <ol className="space-y-2">
        {rounds.map((r) => {
          const finished = r.status === "completed" || r.status === "ended";
          const isDraft = r.status === "draft";
          return (
            <li key={r.id ?? "r1"} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <RoundKindBadge roundNumber={r.roundNumber} kind={r.kind} />
                <RoundStatusBadge status={r.status} />
                {r.decision !== "none" && (
                  <Badge variant="outline" className={cn("w-fit", DECISION[r.decision].className)}>
                    {DECISION[r.decision].label}
                  </Badge>
                )}
                <span className="ml-auto text-sm">
                  {r.score != null ? <span className="font-semibold">{r.score.toFixed(1)}</span> : <span className="text-muted-foreground">no score</span>}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {onOpenRound && r.status !== "cancelled" && (
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => onOpenRound(r.roundNumber)}>
                    View round {r.roundNumber}
                  </Button>
                )}
                {!onOpenRound && r.kind === "manual" && r.roundTwoId && !isDraft && (
                  <Button size="sm" variant="ghost" className="h-7" asChild>
                    <Link href={`/round-two/${r.roundTwoId}`}>Open interview</Link>
                  </Button>
                )}
                {!onOpenRound && r.kind === "ai" && r.sessionId && (
                  <Button size="sm" variant="ghost" className="h-7" asChild>
                    <Link href={`/interviews/${r.aiInterviewId ?? q.data.interviewId}/results?session=${r.sessionId}`}>Report</Link>
                  </Button>
                )}
                {!onOpenRound && r.roundNumber === 1 && r.sessionId && (
                  <Button size="sm" variant="ghost" className="h-7" asChild>
                    <Link href={`/interviews/${q.data.interviewId}/results?session=${r.sessionId}`}>Report</Link>
                  </Button>
                )}
                {isDraft && r.roundNumber >= 2 && <DraftActions round={r} state={draftHost} />}
                {canManage && r.kind === "ai" && r.id && (r.status === "invited" || r.status === "expired") && (
                  <>
                    <Button size="sm" variant="outline" className="h-7" disabled={extend.isLoading} onClick={() => extend.mutate({ roundId: r.id as string, days: 7 })}>
                      Extend 7 days
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 text-destructive" disabled={remove.isLoading} onClick={() => remove.mutate({ roundId: r.id as string })}>
                      Remove
                    </Button>
                  </>
                )}
              </div>
              {showDecisions && canManage && r.roundNumber >= 2 && r.id && (
                <DecisionActions
                  roundId={r.id}
                  roundNumber={r.roundNumber}
                  decision={r.decision}
                  reason={r.decisionReason}
                  notified={!!r.decisionNotifiedAt}
                  canDecide={finished}
                  locked={decisionLockReason(rounds, r.roundNumber)}
                />
              )}
              {showDecisions && canManage && r.roundNumber >= 2 && r.id && (
                <FinalApprovalButton roundId={r.id} roundNumber={r.roundNumber} rounds={rounds} notifiedAt={r.decisionNotifiedAt} candidateName={candidateName} />
              )}
              {r.inviteUrl && r.status === "invited" && <CopyField label={`Candidate link${r.expiresAt ? ` (expires ${new Date(r.expiresAt).toLocaleDateString()})` : ""}`} value={r.inviteUrl} />}
            </li>
          );
        })}
      </ol>

      {canManage && !latestRejected && (
        <div className="space-y-1">
          {!canAdd.ok && <p className="text-xs text-muted-foreground">{canAdd.reason}</p>}
          <Button size="sm" disabled={!canAdd.ok} onClick={() => canAdd.ok && setAdd(canAdd.roundNumber)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {canAdd.ok ? `Add round ${canAdd.roundNumber}` : "Add next round"}
          </Button>
        </div>
      )}
      {sheets}
    </div>
  );
}
