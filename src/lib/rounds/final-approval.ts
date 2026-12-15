import { hasLaterRound, type RoundSummary } from "@/lib/rounds/model";

type Round = Pick<RoundSummary, "roundNumber" | "status" | "decision">;

export type FinalApprovalEligibility =
  | { ok: true }
  | { ok: false; reason: "not_next_round" | "not_finished" | "not_approved" | "later_round" | "already_sent" };

/**
 * "Send final approval" (WhatsApp, next_round_update_utility): only for the candidate's final
 * round, i.e. a finished next round (2+) that is approved with no later round after it
 * (a cancelled later round doesn't count). Approving never sends it; the recruiter does, once.
 * Pure: shared by the server (enforcement) and the button (visibility).
 */
export function finalApprovalEligibility(
  rounds: readonly Round[],
  roundNumber: number,
  alreadySentAt?: string | null,
): FinalApprovalEligibility {
  const me = rounds.find((r) => r.roundNumber === roundNumber);
  if (!me || roundNumber < 2) return { ok: false, reason: "not_next_round" };
  if (me.status !== "completed" && me.status !== "ended") return { ok: false, reason: "not_finished" };
  if (me.decision !== "approved") return { ok: false, reason: "not_approved" };
  if (hasLaterRound([...rounds], roundNumber)) return { ok: false, reason: "later_round" };
  if (alreadySentAt) return { ok: false, reason: "already_sent" };
  return { ok: true };
}

export function finalApprovalBlockMessage(reason: Exclude<FinalApprovalEligibility, { ok: true }>["reason"]): string {
  switch (reason) {
    case "not_next_round":
      return "Final approval is sent from the candidate's last round (Round 2 or later).";
    case "not_finished":
      return "Finish this round before sending the final approval.";
    case "not_approved":
      return "Approve this round before sending the final approval.";
    case "later_round":
      return "A later round exists, so this is not the final round.";
    case "already_sent":
      return "The final approval was already sent.";
  }
}
