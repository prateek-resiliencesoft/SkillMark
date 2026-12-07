"use client";

import type { TimelineData, TimelineRoundData } from "@/components/rounds/pipeline/parts";
import { useRefreshRounds } from "@/hooks/use-refresh-rounds";
import {
  buildSessionRoundTabs,
  roundsNeedPolling,
  resolveSessionRound,
  sessionNextStep,
  sortRounds,
  SESSION_ROUND_PARAM,
  withSessionRoundParam,
  type SessionRoundTab,
} from "@/lib/rounds/session-rounds";
import { trpc } from "@/lib/trpc/client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

/** What the session screen asks its (stable, top-level) planner host to open. */
export type PlannerRequest =
  | { kind: "choose"; roundNumber: number }
  | { kind: "manual"; approveRound1?: boolean; roundTwoId?: string | null }
  | { kind: "ai"; roundId: string | null };

export interface SessionRoundsState {
  sessionId: string;
  candidateId: string | null;
  candidateName?: string | null;
  /** Round 1 first, ascending. Round 1 only (virtual) until the timeline loads. */
  rounds: TimelineRoundData[];
  data: TimelineData | undefined;
  loading: boolean;
  error: string | null;
  retry: () => void;
  canManage: boolean;
  tabs: SessionRoundTab[];
  next: string;
  active: number;
  setActive: (round: number) => void;
  /** A round 2+ exists, so the tabs are worth showing. */
  hasNextRounds: boolean;
  openPlanner: (req: PlannerRequest) => void;
  refreshRounds: () => void;
}

const Ctx = createContext<SessionRoundsState | null>(null);
export const SessionRoundsProvider = Ctx.Provider;

/** Rounds state of the session screen, or null outside it (e.g. the candidate sheet). */
export function useSessionRoundsCtx(): SessionRoundsState | null {
  return useContext(Ctx);
}

function readParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(SESSION_ROUND_PARAM);
}

/**
 * Every round of the session's candidate (`rounds.timeline`) and the selected one (`?round=`, kept
 * with replaceState so nothing navigates). Polls while a round is invited / scheduled / live or a
 * report is being written.
 */
export function useSessionRounds(opts: {
  sessionId: string;
  candidateId: string | null;
  candidateName?: string | null;
  round1SessionStatus: string | null | undefined;
  enabled: boolean;
  openPlanner: (req: PlannerRequest) => void;
}): SessionRoundsState {
  const { sessionId, candidateId, candidateName, round1SessionStatus, enabled, openPlanner } = opts;
  const refreshRounds = useRefreshRounds();
  const q = trpc.rounds.timeline.useQuery(
    { candidateId: candidateId ?? "" },
    {
      enabled: enabled && !!candidateId,
      retry: 1,
      refetchInterval: (d) => (d && roundsNeedPolling(d.rounds) ? 15_000 : false),
    },
  );
  const rounds = useMemo(() => sortRounds(q.data?.rounds ?? []), [q.data]);
  const tabs = useMemo(() => buildSessionRoundTabs(rounds, round1SessionStatus), [rounds, round1SessionStatus]);
  const next = useMemo(() => sessionNextStep(rounds, round1SessionStatus), [rounds, round1SessionStatus]);

  const [param, setParam] = useState<string | null>(() => readParam());
  // Another session in the same screen: start from the URL again. Only on a real change, so the
  // first load (candidate still unknown) never drops a deep-linked ?round=.
  const prevSession = useRef(sessionId);
  useEffect(() => {
    if (prevSession.current === sessionId) return;
    prevSession.current = sessionId;
    setParam(readParam());
  }, [sessionId]);
  useEffect(() => {
    const onPop = () => setParam(readParam());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // Leaving the session screen: don't leave ?round= behind for the list.
  useEffect(
    () => () => {
      if (!readParam()) return;
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${withSessionRoundParam(window.location.search, null)}${window.location.hash}`);
    },
    [],
  );

  const hasNextRounds = rounds.some((r) => r.roundNumber >= 2);
  // Until the timeline is known, honour an explicit ?round=1 only; otherwise stay on Round 1.
  const active = q.data ? resolveSessionRound(param, rounds) : 1;
  const setActive = useCallback((round: number) => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withSessionRoundParam(window.location.search, round)}${window.location.hash}`);
    setParam(String(round));
  }, []);

  return {
    sessionId,
    candidateId,
    candidateName,
    rounds,
    data: q.data,
    loading: enabled && !!candidateId && q.isLoading,
    error: q.isError ? q.error.message : null,
    retry: () => void q.refetch(),
    canManage: !!q.data?.canManage,
    tabs,
    next,
    active: hasNextRounds ? active : 1,
    setActive,
    hasNextRounds,
    openPlanner,
    refreshRounds,
  };
}
