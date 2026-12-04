"use client";

import { trpc } from "@/lib/trpc/client";
import { useCallback } from "react";

/**
 * One invalidation for everything that shows a candidate's rounds: the round chain, the Next
 * Rounds page, the legacy Round 2 lookups, the session report (Round 1 decision) and session lists.
 * Call it after any round / decision mutation, on success and on error (the server may have
 * written part of it before failing).
 */
export function useRefreshRounds(): () => void {
  const utils = trpc.useUtils();
  return useCallback(() => {
    void utils.rounds.timeline.invalidate();
    void utils.rounds.pipeline.invalidate();
    void utils.rounds.queue.invalidate();
    void utils.rounds.list.invalidate();
    void utils.roundTwo.roundsForCandidate.invalidate();
    void utils.roundTwo.forCandidate.invalidate();
    void utils.roundTwo.createEligibility.invalidate();
    void utils.roundTwo.projectRoundMeta.invalidate();
    void utils.roundTwo.watchlist.invalidate();
    void utils.roundTwo.list.invalidate();
    void utils.roundTwo.get.invalidate();
    void utils.analysis.getSessionSummary.invalidate();
    void utils.session.listByInterview.invalidate();
  }, [utils]);
}
