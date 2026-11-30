/** Recruiter outcome on a candidate after media review or incomplete follow-up. */
export const CANDIDATE_DECISION_STATUSES = [
  "none",
  "approved",
  "rejected",
  "followup_sent",
] as const;

export type CandidateDecisionStatus = (typeof CANDIDATE_DECISION_STATUSES)[number];

export function decisionStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "approved":
      return "R1 Approved";
    case "rejected":
      return "R1 Rejected";
    case "followup_sent":
      return "R1 Follow-up sent";
    default:
      return "";
  }
}
