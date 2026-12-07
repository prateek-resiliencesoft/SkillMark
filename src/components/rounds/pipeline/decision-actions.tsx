"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRoundDecision } from "./use-round-decision";
import { useState } from "react";

type Current = "none" | "approved" | "rejected" | "hold";

/** Approve / hold / reject one finished round, with Resume and Reopen, an inline reject form and a 5 s Undo. */
export function DecisionActions({
  roundId,
  roundNumber,
  decision,
  reason,
  notified,
  canDecide,
  locked,
}: {
  roundId: string;
  roundNumber: number;
  decision: Current;
  reason?: string | null;
  notified?: boolean;
  /** False until the round has finished. */
  canDecide: boolean;
  /** Set when a later round exists: the decision is shown but can't change (server refuses too). */
  locked?: string | null;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState("");
  const [tell, setTell] = useState(false);
  const { decide, busy } = useRoundDecision(() => setRejecting(false));
  const subject = `Round ${roundNumber}`;
  const set = (next: "approved" | "hold" | "none") => decide({ roundIds: [roundId], decision: next, previous: decision, subject });

  if (locked) {
    return <p className="text-xs text-muted-foreground">{locked}</p>;
  }

  if (rejecting) {
    return (
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor={`why-${roundId}`} className="text-sm">
            Why is round {roundNumber} not moving forward?
          </Label>
          <Textarea
            id={`why-${roundId}`}
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            rows={3}
            placeholder="Optional. Kept on file; included in the message only if you tell the candidate."
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={tell} onCheckedChange={(v) => setTell(v === true)} />
          Tell the candidate (email and WhatsApp)
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() =>
              decide({ roundIds: [roundId], decision: "rejected", previous: decision, reason: why, notifyCandidate: tell, subject })
            }
          >
            Reject round {roundNumber}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setRejecting(false)}>
            Cancel
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Rejecting ends this candidate&apos;s rounds. You can reopen it later.</p>
      </div>
    );
  }

  if (decision === "rejected") {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <div className="min-w-0 flex-1 text-muted-foreground">
          {reason ? <span>Reason: {reason}. </span> : null}
          {notified ? "Candidate was told." : "Candidate was not told."}
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => set("none")}>
          Reopen
        </Button>
      </div>
    );
  }

  if (!canDecide && decision === "none") return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {decision !== "approved" && (
        <Button disabled={busy} onClick={() => set("approved")}>
          Approve
        </Button>
      )}
      {decision === "hold" ? (
        <Button variant="outline" disabled={busy} onClick={() => set("none")}>
          Resume
        </Button>
      ) : decision === "none" ? (
        <Button variant="outline" disabled={busy} onClick={() => set("hold")}>
          Hold
        </Button>
      ) : (
        <Button variant="outline" disabled={busy} onClick={() => set("none")}>
          Reopen
        </Button>
      )}
      {decision !== "approved" && (
        <Button variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setRejecting(true)}>
          Reject
        </Button>
      )}
    </div>
  );
}
