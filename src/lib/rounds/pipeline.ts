/** Next Rounds page: where a candidate stands in their round chain (pure, shared by server + client). */
import type { RoundDecision, RoundKind, RoundStatus } from "@/lib/rounds/model";

export type PipelineState =
  | "live"
  | "decide"
  | "report"
  | "draft"
  | "stalled"
  | "ready"
  | "in_progress"
  | "hold"
  | "rejected";

export type PipelineGroup = "needs_action" | "in_progress" | "on_hold" | "finished";

export interface PipelineRoundInput {
  roundNumber: number;
  kind: RoundKind;
  status: RoundStatus;
  decision: RoundDecision | "none";
  /** Manual rounds only: pending | generating | ready | failed. */
  reportStatus?: string | null;
}

export interface PipelineSummary {
  state: PipelineState;
  group: PipelineGroup;
  /** The round this candidate is currently on (the newest). */
  currentRound: number;
  /** The number a new round would get (replaces a cancelled manual round in place). */
  nextRoundNumber: number;
  label: string;
}

const GROUP: Record<PipelineState, PipelineGroup> = {
  live: "needs_action",
  decide: "needs_action",
  report: "needs_action",
  draft: "needs_action",
  stalled: "needs_action",
  ready: "needs_action",
  in_progress: "in_progress",
  hold: "on_hold",
  rejected: "finished",
};

/** Sort weight inside "Needs action": what to look at first. */
export const STATE_PRIORITY: Record<PipelineState, number> = {
  live: 0,
  decide: 1,
  report: 2,
  stalled: 3,
  draft: 4,
  ready: 5,
  in_progress: 6,
  hold: 7,
  rejected: 8,
};

const FINISHED: ReadonlySet<RoundStatus> = new Set(["completed", "ended"]);

/** `rounds` is the full timeline (round 1 first). */
export function summarizePipeline(rounds: PipelineRoundInput[]): PipelineSummary {
  const sorted = [...rounds].sort((a, b) => a.roundNumber - b.roundNumber);
  const latest = sorted[sorted.length - 1] ?? { roundNumber: 1, kind: "ai" as const, status: "completed" as const, decision: "approved" as const };
  const n = latest.roundNumber;
  const make = (state: PipelineState, label: string, nextRoundNumber = n + 1): PipelineSummary => ({
    state,
    group: GROUP[state],
    currentRound: n,
    nextRoundNumber,
    label,
  });

  if (latest.decision === "rejected") return make("rejected", `Rejected after round ${n}`);
  if (latest.decision === "hold") return make("hold", `Round ${n} on hold`);

  if (n >= 2) {
    const s = latest.status;
    if (latest.kind === "manual" && s === "in_progress") return make("live", `Round ${n} live now`);
    if (FINISHED.has(s)) {
      if (latest.decision === "approved") return make("ready", `Ready for round ${n + 1}`);
      const rs = latest.kind === "manual" ? latest.reportStatus : null;
      if (rs === "failed") return make("report", `Round ${n} report failed`);
      if (rs === "pending" || rs === "generating") return make("report", `Round ${n} report generating`);
      return make("decide", `Round ${n} needs a decision`);
    }
    if (s === "draft") return make("draft", `Round ${n} is a draft`);
    if (s === "cancelled" || s === "no_show") {
      if (latest.kind === "manual") return make("ready", s === "no_show" ? `Round ${n} no-show, reschedule` : `Round ${n} cancelled, reschedule`, n);
      return make("stalled", `Candidate left round ${n} early`, n);
    }
    if (s === "expired") return make("in_progress", `Round ${n} link expired`);
    if (s === "scheduled") return make("in_progress", `Round ${n} scheduled`);
    if (s === "invited") return make("in_progress", `Round ${n} invited`);
    return make("in_progress", `Round ${n} in progress`);
  }

  // Only round 1 so far (the page lists candidates approved in round 1).
  return make("ready", "Ready for round 2");
}
