"use client";

import { ManualRoundPanel } from "@/components/candidates/round-details";
import { CopyField } from "@/components/round-two/create-round-two-sheet";
import type { TimelineRoundData } from "@/components/rounds/pipeline/parts";
import { DecisionActions } from "@/components/rounds/pipeline/decision-actions";
import { FinalApprovalButton } from "@/components/rounds/final-approval-button";
import { RoundStatusBadge } from "@/components/rounds/next-rounds-panel";
import { useSessionRoundsCtx, type SessionRoundsState } from "@/components/session/session-rounds";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { canAddNextRound, decisionLockReason } from "@/lib/rounds/model";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Bot, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

const DECISION_TEXT = {
  approved: { label: "Approved", className: "text-green-700 dark:text-green-400" },
  rejected: { label: "Rejected", className: "text-red-700 dark:text-red-400" },
  hold: { label: "On hold", className: "text-amber-700 dark:text-amber-400" },
} as const;

const finished = (r: Pick<TimelineRoundData, "status">) => r.status === "completed" || r.status === "ended";

/** Continue / Remove for a round that was never scheduled (manual or AI). Remove asks first. */
export function DraftActions({
  round,
  state,
}: {
  round: TimelineRoundData;
  state: Pick<SessionRoundsState, "canManage" | "refreshRounds" | "openPlanner">;
}) {
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const done = { onSuccess: state.refreshRounds, onError: (e: { message: string }) => (toast({ title: "Couldn't remove the round", description: e.message, variant: "destructive" }), state.refreshRounds()) };
  const removeManual = trpc.rounds.removeManualDraft.useMutation(done);
  const removeAi = trpc.rounds.cancelAi.useMutation(done);
  const busy = removeManual.isLoading || removeAi.isLoading;
  if (!state.canManage || !round.id) return null;
  const id = round.id;
  if (confirm) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Remove round {round.roundNumber}? Nothing was sent yet.</span>
        <Button
          size="sm"
          variant="destructive"
          disabled={busy}
          onClick={() => (round.kind === "manual" ? removeManual.mutate({ roundId: id }) : removeAi.mutate({ roundId: id }))}
        >
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />}
          Remove
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
          Cancel
        </Button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-2">
      <Button
        size="sm"
        onClick={() => state.openPlanner(round.kind === "manual" ? { kind: "manual", roundTwoId: round.roundTwoId } : { kind: "ai", roundId: id })}
      >
        Continue draft
      </Button>
      <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirm(true)}>
        Remove
      </Button>
    </span>
  );
}

/** An AI next round: status, score, summary and its actions (the report itself is its own session). */
function AiRoundPanel({ round, state }: { round: TimelineRoundData; state: SessionRoundsState }) {
  const { toast } = useToast();
  const fail = (title: string) => (e: { message: string }) => (toast({ title, description: e.message, variant: "destructive" }), state.refreshRounds());
  const extend = trpc.rounds.extendAiInvite.useMutation({ onSuccess: state.refreshRounds, onError: fail("Couldn't extend the link") });
  const remove = trpc.rounds.cancelAi.useMutation({ onSuccess: state.refreshRounds, onError: fail("Couldn't remove the round") });
  const n = round.roundNumber;
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Bot className="h-4 w-4 text-primary" aria-hidden /> Round {n} · AI interview
        </h3>
        <RoundStatusBadge status={round.status} />
        <span className="ml-auto text-sm">
          {round.score != null ? <span className="font-semibold tabular-nums">{round.score.toFixed(1)} / 10</span> : <span className="text-muted-foreground">No score yet</span>}
        </span>
      </div>
      {round.objective && <p className="text-sm text-muted-foreground">Focus: {round.objective}</p>}
      {round.status === "draft" && <p className="text-sm">The questions are not sent yet. Continue the draft to send the invite, or remove it.</p>}
      {round.status === "cancelled" && <p className="text-sm">The candidate left this round before finishing. Remove it to try again.</p>}
      {round.summary && <p className="whitespace-pre-line text-sm">{round.summary}</p>}
      {round.inviteUrl && round.status === "invited" && (
        <CopyField label={`Candidate link${round.expiresAt ? ` (expires ${new Date(round.expiresAt).toLocaleDateString()})` : ""}`} value={round.inviteUrl} />
      )}
      <div className="flex flex-wrap gap-2">
        {round.sessionId && round.aiInterviewId && (
          <Button size="sm" variant="outline" asChild>
            <Link href={`/interviews/${round.aiInterviewId}/results?session=${round.sessionId}`}>Open round {n} report</Link>
          </Button>
        )}
        {round.status === "draft" && <DraftActions round={round} state={state} />}
        {state.canManage && round.id && (round.status === "invited" || round.status === "expired") && (
          <>
            <Button size="sm" variant="outline" disabled={extend.isLoading} onClick={() => extend.mutate({ roundId: round.id as string, days: 7 })}>
              Extend 7 days
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isLoading} onClick={() => remove.mutate({ roundId: round.id as string })}>
              Remove
            </Button>
          </>
        )}
        {state.canManage && round.id && round.status === "cancelled" && (
          <Button size="sm" variant="outline" disabled={remove.isLoading} onClick={() => remove.mutate({ roundId: round.id as string })}>
            Remove round {n}
          </Button>
        )}
      </div>
    </section>
  );
}

/** The selected round 2+ on the session screen. */
export function NextRoundContent({ round }: { round: TimelineRoundData }) {
  const state = useSessionRoundsCtx();
  if (!state) return null;
  if (round.kind === "ai") return <AiRoundPanel round={round} state={state} />;
  if (!round.roundTwoId) {
    return <p className="rounded-lg border p-4 text-sm text-muted-foreground">Round {round.roundNumber} was removed. Add it again from the decision panel.</p>;
  }
  return <ManualRoundPanel roundTwoId={round.roundTwoId} roundNumber={round.roundNumber} draftActions={<DraftActions round={round} state={state} />} />;
}

/** "Add round N+1" when this is the newest round and the chain allows it (copy explains why not). */
export function AddNextRoundButton({ state, afterRound, className }: { state: SessionRoundsState; afterRound: number; className?: string }) {
  const latest = state.rounds[state.rounds.length - 1];
  if (!state.canManage || !latest || latest.roundNumber !== afterRound) {
    // A removed round N can be added again from round N-1's panel.
    if (!(state.canManage && latest && latest.status === "cancelled" && latest.kind === "manual" && latest.roundNumber === afterRound + 1)) return null;
  }
  const gate = canAddNextRound(state.rounds);
  if (!gate.ok) {
    // Only explain when it is about this round (not "rejected", which the decision already shows).
    if (latest?.decision === "rejected") return null;
    return <p className={cn("text-xs text-muted-foreground", className)}>{gate.reason}</p>;
  }
  return (
    <Button size="sm" className={cn("w-full", className)} onClick={() => state.openPlanner({ kind: "choose", roundNumber: gate.roundNumber })}>
      <Plus className="mr-1.5 h-3.5 w-3.5" /> {gate.replaces ? `Add round ${gate.roundNumber} again` : `Add round ${gate.roundNumber}`}
    </Button>
  );
}

/** Decision for a round 2+, in the sticky rail. Locked once a later round exists. */
export function NextRoundDecision({ round }: { round: TimelineRoundData }) {
  const state = useSessionRoundsCtx();
  if (!state || !round.id) return null;
  const n = round.roundNumber;
  const locked = decisionLockReason(state.rounds, n);
  const done = finished(round);
  const d = round.decision !== "none" ? DECISION_TEXT[round.decision] : null;
  return (
    <div className="space-y-3">
      <p className={cn("text-sm font-medium", d?.className ?? "text-muted-foreground")}>
        {d ? d.label : done ? "Waiting for your decision." : `Decide once round ${n} has finished.`}
      </p>
      {round.decision === "rejected" && round.decisionReason && <p className="line-clamp-3 text-xs text-muted-foreground">{round.decisionReason}</p>}
      {state.canManage ? (
        <DecisionActions
          roundId={round.id}
          roundNumber={n}
          decision={round.decision}
          reason={round.decisionReason}
          notified={!!round.decisionNotifiedAt}
          canDecide={done}
          locked={locked}
        />
      ) : (
        <p className="text-xs text-muted-foreground">Deciding needs the &quot;Manage next rounds&quot; permission.</p>
      )}
      {state.canManage && (
        <FinalApprovalButton
          roundId={round.id}
          roundNumber={n}
          rounds={state.rounds}
          notifiedAt={round.decisionNotifiedAt}
        />
      )}
      <AddNextRoundButton state={state} afterRound={n} />
    </div>
  );
}
