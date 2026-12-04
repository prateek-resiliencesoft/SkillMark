"use client";

import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { useCallback, useEffect, useRef } from "react";

export type Decision = "approved" | "rejected" | "hold";
type Previous = Decision | "none";

const UNDO_MS = 5000;

const PAST: Record<Decision | "none", string> = {
  approved: "Approved",
  rejected: "Rejected",
  hold: "Put on hold",
  none: "Reopened",
};

/**
 * Record a decision on one or many rounds with a short Undo window.
 * Telling a rejected candidate waits out the window, so an undone rejection never sends anything.
 */
export function useRoundDecision(onChanged: () => void) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const decideOne = trpc.rounds.decide.useMutation();
  const decideMany = trpc.rounds.bulkDecide.useMutation();
  const notify = trpc.rounds.notifyRejected.useMutation();
  const pending = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; roundIds: string[] }>());
  const sendRef = useRef<(ids: string[]) => void>(() => {});

  const refresh = useCallback(() => {
    void utils.rounds.pipeline.invalidate();
    void utils.rounds.timeline.invalidate();
    void utils.rounds.queue.invalidate();
    void utils.rounds.list.invalidate();
    onChanged();
  }, [utils, onChanged]);

  const send = useCallback(
    (roundIds: string[]) => {
      for (const roundId of roundIds) notify.mutate({ roundId });
    },
    [notify],
  );

  sendRef.current = send;

  // Leaving the page inside the window still tells the candidate: the decision was already saved.
  useEffect(() => {
    const queued = pending.current;
    return () => {
      for (const { timer, roundIds } of queued.values()) {
        clearTimeout(timer);
        sendRef.current(roundIds);
      }
      queued.clear();
    };
  }, []);

  const apply = useCallback(
    async (roundIds: string[], decision: Decision | "none", reason?: string) => {
      if (roundIds.length === 1) {
        await decideOne.mutateAsync({ roundId: roundIds[0], decision, reason });
        return roundIds.length;
      }
      const { results } = await decideMany.mutateAsync({ roundIds, decision, reason });
      const failed = results.filter((r) => !r.ok);
      if (failed.length) {
        toast({
          title: `${failed.length} of ${results.length} not updated`,
          description: failed[0].error,
          variant: "destructive",
        });
      }
      return results.length - failed.length;
    },
    [decideOne, decideMany, toast],
  );

  const decide = useCallback(
    async (input: {
      roundIds: string[];
      decision: Decision | "none";
      previous?: Previous;
      reason?: string;
      notifyCandidate?: boolean;
      /** e.g. "Round 2" or "3 candidates". */
      subject: string;
    }) => {
      const { roundIds, decision, previous = "none", reason, notifyCandidate, subject } = input;
      let done: number;
      try {
        done = await apply(roundIds, decision, reason);
      } catch (err) {
        toast({ title: "Couldn't save the decision", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
        return;
      }
      refresh();
      if (done === 0) return;

      const key = roundIds.join(",");
      const willNotify = decision === "rejected" && notifyCandidate;
      if (willNotify) {
        pending.current.set(key, {
          roundIds,
          timer: setTimeout(() => {
            pending.current.delete(key);
            send(roundIds);
          }, UNDO_MS),
        });
      }

      const t = toast({
        title: `${PAST[decision]}: ${subject}`,
        description: willNotify ? "The candidate is told in 5 seconds." : undefined,
        duration: UNDO_MS,
        action: (
          <ToastAction
            altText="Undo"
            onClick={async () => {
              const queued = pending.current.get(key);
              if (queued) {
                clearTimeout(queued.timer);
                pending.current.delete(key);
              }
              t.dismiss();
              try {
                await apply(roundIds, previous === "none" ? "none" : previous);
                refresh();
              } catch (err) {
                toast({ title: "Couldn't undo", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
              }
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    },
    [apply, refresh, send, toast],
  );

  return { decide, busy: decideOne.isLoading || decideMany.isLoading };
}
