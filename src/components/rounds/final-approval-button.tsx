"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRefreshRounds } from "@/hooks/use-refresh-rounds";
import { useToast } from "@/hooks/use-toast";
import { previewRoundOutcomeWhatsapp } from "@/lib/messaging/round-outcome-whatsapp";
import { finalApprovalEligibility } from "@/lib/rounds/final-approval";
import type { RoundSummary } from "@/lib/rounds/model";
import { trpc } from "@/lib/trpc/client";
import { CheckCircle2, Loader2 } from "lucide-react";
import { useState } from "react";

/**
 * "Send final approval" next to a finished round's decision. Shown only when this is the
 * candidate's final round and it is approved. Asks for confirmation with the WhatsApp preview;
 * once sent it shows "Final approval sent" (server records it too).
 */
export function FinalApprovalButton({
  roundId,
  roundNumber,
  rounds,
  notifiedAt,
  candidateName,
}: {
  roundId: string;
  roundNumber: number;
  rounds: readonly Pick<RoundSummary, "roundNumber" | "status" | "decision">[];
  notifiedAt?: string | null;
  candidateName?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [sentNow, setSentNow] = useState(false);
  const { toast } = useToast();
  const refreshRounds = useRefreshRounds();
  const send = trpc.rounds.sendFinalApproval.useMutation();

  const eligible = finalApprovalEligibility(rounds, roundNumber).ok;
  const sent = !!notifiedAt || sentNow;
  if (!eligible) return null;
  if (sent) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> Final approval sent
        {notifiedAt ? ` on ${new Date(notifiedAt).toLocaleDateString()}` : ""}
      </p>
    );
  }

  const confirm = async () => {
    try {
      const r = await send.mutateAsync({ roundId });
      if ("skipped" in r) {
        toast({ title: "Final approval was already sent" });
        setSentNow(true);
      } else if (r.whatsapp?.status === "sent") {
        toast({ title: "Final approval sent on WhatsApp" });
        setSentNow(true);
      } else {
        toast({
          title: "Final approval not sent",
          description: r.whatsapp?.error ?? "WhatsApp could not send it.",
          variant: "destructive",
        });
      }
      setOpen(false);
      refreshRounds();
    } catch (err) {
      toast({ title: "Couldn't send the final approval", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Send final approval
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Send final approval?</DialogTitle>
            <DialogDescription>
              Tells the candidate on WhatsApp that they cleared all interview rounds. This is sent only when you confirm.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-muted/40 p-3">
            <p className="mb-1 text-xs font-medium">WhatsApp preview</p>
            <pre className="whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-muted-foreground">
              {previewRoundOutcomeWhatsapp(candidateName || "Candidate", { kind: "final_approved" })}
            </pre>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={send.isLoading} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={send.isLoading} onClick={() => void confirm()}>
              {send.isLoading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />}
              Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
