"use client";

import { panelDeliveryLine } from "@/components/round-two/panel-add-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc/client";
import { Loader2, Send } from "lucide-react";
import { useState } from "react";

type Panelist = { id: string; name: string; phone: string | null };

/** "Resend links": pick the candidate, the panel or both, then see what reached whom. */
export function ResendLinksButton({
  roundId,
  candidatePhone,
  panel,
  onSent,
}: {
  roundId: string;
  candidatePhone: string | null;
  panel: Panelist[];
  onSent: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [toCandidate, setToCandidate] = useState(true);
  const [toPanel, setToPanel] = useState(false);
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<{ who: string; line: string }[]>([]);
  const candidateLink = trpc.roundTwo.resendCandidateLink.useMutation();
  const panelLink = trpc.roundTwo.resendPanelInvite.useMutation();
  const panelSelected = toPanel && panel.length > 0;

  const close = (v: boolean) => {
    if (sending) return;
    setOpen(v);
    if (!v) {
      // Back to the safe default, so panel links are never rotated by a leftover tick.
      setResults([]);
      setToCandidate(true);
      setToPanel(false);
    }
  };

  // One at a time, so one failure is reported against its person and the rest still go out.
  const send = async () => {
    setSending(true);
    const out: { who: string; line: string }[] = [];
    const failed = (err: unknown) => `not sent (${err instanceof Error ? err.message : String(err)})`;
    if (toCandidate) {
      try {
        const r = await candidateLink.mutateAsync({ id: roundId });
        out.push({ who: "Candidate", line: panelDeliveryLine({ phone: candidatePhone, delivery: r.email, whatsapp: r.whatsapp }) });
      } catch (err) {
        out.push({ who: "Candidate", line: failed(err) });
      }
    }
    for (const p of panelSelected ? panel : []) {
      try {
        const r = await panelLink.mutateAsync({ id: roundId, participantId: p.id });
        out.push({ who: p.name, line: panelDeliveryLine(r) });
      } catch (err) {
        out.push({ who: p.name, line: failed(err) });
      }
    }
    setResults(out);
    setSending(false);
    onSent();
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Send className="mr-1.5 h-3.5 w-3.5" /> Resend links
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Send the join link to whom?</DialogTitle>
            <DialogDescription>Goes out on WhatsApp and email.</DialogDescription>
          </DialogHeader>
          {results.length > 0 ? (
            <div className="space-y-3">
              <ul className="space-y-2 text-sm">
                {results.map((r, n) => (
                  <li key={n}>
                    <div className="break-all font-medium">{r.who}</div>
                    <div className="text-xs text-muted-foreground">{r.line}</div>
                  </li>
                ))}
              </ul>
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => close(false)}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={toCandidate} onCheckedChange={(v) => setToCandidate(v === true)} />
                Candidate{candidatePhone ? ` (${candidatePhone})` : ""}
              </label>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={panelSelected} disabled={panel.length === 0} onCheckedChange={(v) => setToPanel(v === true)} />
                  Panelists ({panel.length})
                </label>
                {panelSelected && (
                  <p className="pl-6 text-xs text-muted-foreground">Each panelist gets a new link; their earlier one stops working.</p>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => close(false)} disabled={sending}>
                  Cancel
                </Button>
                <Button onClick={() => void send()} disabled={sending || (!toCandidate && !panelSelected)}>
                  {sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />}
                  Send
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
