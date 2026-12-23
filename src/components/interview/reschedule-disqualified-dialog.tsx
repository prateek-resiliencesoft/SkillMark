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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { CalendarClock, Check, Copy, Loader2 } from "lucide-react";
import { useState } from "react";

/**
 * Admin-only "Reschedule" for a disqualified interview: confirm (optional note), then show the
 * new interview link with a Copy button. Nothing is sent to the candidate.
 */
export function RescheduleDisqualifiedButton({
  sessionId,
  candidateName,
  onDone,
  iconOnly = false,
}: {
  sessionId: string;
  candidateName?: string | null;
  onDone?: () => void;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [link, setLink] = useState<{ url: string; expiresAt: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const reschedule = trpc.session.rescheduleDisqualified.useMutation();

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      if (link) onDone?.();
      setNote("");
      setLink(null);
      setCopied(false);
    }
  };

  const submit = async () => {
    try {
      const r = await reschedule.mutateAsync({ sessionId, note: note.trim() || undefined });
      setLink({ url: r.inviteLink, expiresAt: r.expiresAt });
      void utils.invalidate();
    } catch (err) {
      toast({ title: "Couldn't reschedule", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Couldn't copy", description: "Select the link and copy it manually." });
    }
  };

  return (
    <>
      {iconOnly ? (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label="Reschedule disqualified interview"
          title="Reschedule (admin)"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <CalendarClock className="h-3.5 w-3.5 text-primary" aria-hidden />
        </Button>
      ) : (
        <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)}>
          <CalendarClock className="mr-1.5 h-4 w-4" />
          Reschedule interview
        </Button>
      )}
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
          {link ? (
            <>
              <DialogHeader>
                <DialogTitle>Interview rescheduled</DialogTitle>
                <DialogDescription>
                  Share this new link with the candidate. The disqualified attempt is kept for audit, and the old link no longer works.
                  Nothing was sent to the candidate.
                </DialogDescription>
              </DialogHeader>
              <div className="flex items-center gap-2">
                <Input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="New interview link" />
                <Button type="button" variant="outline" size="icon" onClick={() => void copy()} aria-label="Copy link">
                  {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              {link.expiresAt && (
                <p className="text-xs text-muted-foreground">Link expires {new Date(link.expiresAt).toLocaleString()}.</p>
              )}
              <DialogFooter>
                <Button onClick={() => close(false)}>Done</Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Reschedule disqualified interview?</DialogTitle>
                <DialogDescription>
                  {candidateName ? `${candidateName} ` : "The candidate "}will get a fresh attempt with a new interview link.
                  The disqualified attempt stays in the history. The candidate is not messaged automatically.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor={`reschedule-note-${sessionId}`}>Note (optional)</Label>
                <Textarea
                  id={`reschedule-note-${sessionId}`}
                  value={note}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Why is this interview being rescheduled?"
                />
              </div>
              <DialogFooter>
                <Button variant="outline" disabled={reschedule.isLoading} onClick={() => close(false)}>
                  Cancel
                </Button>
                <Button disabled={reschedule.isLoading} onClick={() => void submit()}>
                  {reschedule.isLoading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />}
                  Reschedule
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
