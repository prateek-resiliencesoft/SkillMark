"use client";

import { useProject } from "@/components/project-provider";
import { CopyField } from "@/components/round-two/create-round-two-sheet";
import { PlanEditor } from "@/components/round-two/plan-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import type { QuestionPlanItem } from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Loader2, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Mode = "fixed" | "dynamic";

/** Pick one of the project's interviews and import its questions as the plan. */
function TemplatePicker({ value, onChange, onImport }: { value: string; onChange: (id: string) => void; onImport: () => void }) {
  const { currentProject } = useProject();
  const options = trpc.interview.options.useQuery({ projectId: currentProject?.id ?? "" }, { enabled: !!currentProject?.id });
  const list = options.data?.options ?? [];
  if (list.length === 0) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-[220px] flex-1 space-y-1">
        <Label className="text-xs">Or reuse the questions of an existing interview</Label>
        <select value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-full rounded-md border bg-background px-2 text-sm">
          <option value="">Choose an interview…</option>
          {list.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title}
            </option>
          ))}
        </select>
      </div>
      <Button variant="outline" disabled={!value} onClick={onImport}>
        Import questions
      </Button>
    </div>
  );
}

/**
 * Plan an AI next round: pick fixed questions (write, AI draft or reuse an interview) or let the
 * AI decide live, set when the link expires, then send the candidate their invite.
 * `roundId` continues an existing draft; without it a new draft round is created on open.
 */
export function AiRoundSheet({
  open,
  onOpenChange,
  candidateId,
  candidateName,
  roundId: resumeId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidateId: string;
  candidateName?: string | null;
  roundId?: string | null;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [roundId, setRoundId] = useState<string | null>(resumeId ?? null);
  const [roundNumber, setRoundNumber] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("fixed");
  const [objective, setObjective] = useState("");
  const [days, setDays] = useState(7);
  const [plan, setPlan] = useState<QuestionPlanItem[]>([]);
  const [instruction, setInstruction] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [invite, setInvite] = useState<{ inviteUrl: string; delivery: { email?: { status?: string; error?: string } } } | null>(null);
  const started = useRef(false);

  const timeline = trpc.rounds.timeline.useQuery({ candidateId }, { enabled: open });

  const done = () => {
    void utils.rounds.timeline.invalidate({ candidateId });
    void utils.rounds.queue.invalidate();
    void utils.rounds.list.invalidate();
  };

  const create = trpc.rounds.createAi.useMutation({
    onSuccess: (r) => {
      setRoundId(r.id);
      setRoundNumber(r.roundNumber);
      done();
    },
    onError: (err) => {
      toast({ title: "Couldn't start the round", description: err.message, variant: "destructive" });
      onOpenChange(false);
    },
  });
  const save = trpc.rounds.saveAiPlan.useMutation({
    onError: (err) => toast({ title: "Couldn't save", description: err.message, variant: "destructive" }),
  });
  const draft = trpc.rounds.draftAiPlan.useMutation({
    onSuccess: (r) => {
      setPlan(r.plan);
      toast({ title: "Draft ready", description: r.reply.slice(0, 160) || undefined });
    },
    onError: (err) => toast({ title: "AI draft failed", description: err.message, variant: "destructive" }),
  });
  const send = trpc.rounds.sendAiInvite.useMutation({
    onSuccess: (r) => {
      setInvite(r as typeof invite);
      done();
    },
    onError: (err) => toast({ title: "Couldn't send the invite", description: err.message, variant: "destructive" }),
  });

  // Continue a draft: prefill from the timeline.
  const existing = timeline.data?.rounds.find((r) => r.id === resumeId);
  useEffect(() => {
    if (!existing) return;
    setRoundNumber(existing.roundNumber);
    if (existing.aiMode) setMode(existing.aiMode);
    setObjective((o) => o || existing.objective || "");
    setPlan((p) => (p.length ? p : existing.questionPlan));
  }, [existing]);

  // New round: create the draft once when opened.
  useEffect(() => {
    if (open && !resumeId && !roundId && !started.current) {
      started.current = true;
      create.mutate({ candidateId, aiMode: "fixed", objective: "", expiresInDays: 7 });
    }
    if (!open) {
      started.current = false;
      setInvite(null);
      if (!resumeId) {
        setRoundId(null);
        setPlan([]);
        setObjective("");
        setMode("fixed");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const clean = plan.filter((q) => q.text.trim());
  const busy = save.isLoading || send.isLoading;

  const persist = async () => {
    if (!roundId) return false;
    try {
      await save.mutateAsync({ roundId, questionPlan: clean, aiMode: mode, objective, expiresInDays: days });
      done();
      return true;
    } catch {
      return false;
    }
  };

  const importTemplate = async () => {
    if (!templateId) return;
    try {
      const qs = await utils.rounds.templateQuestions.fetch({ interviewId: templateId });
      if (qs.length === 0) {
        toast({ title: "That interview has no questions", variant: "destructive" });
        return;
      }
      setPlan(qs);
    } catch (err) {
      toast({ title: "Couldn't import", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <SheetHeader className="border-b px-6 py-4 pr-12">
          <SheetTitle>
            AI round{roundNumber ? ` ${roundNumber}` : ""}
            {candidateName ? ` · ${candidateName}` : ""}
          </SheetTitle>
          <SheetDescription>
            The candidate takes this with the AI interviewer, using a link that expires. The AI sees every earlier round.
          </SheetDescription>
        </SheetHeader>

        {!roundId ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Preparing the round…
          </div>
        ) : invite ? (
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="rounded-lg border border-green-600/40 bg-green-600/5 p-4 text-sm">
              Invite ready.{" "}
              {invite.delivery.email?.status === "sent"
                ? "The candidate was emailed their link."
                : "Share the link below" + (invite.delivery.email?.error ? ` (email failed: ${invite.delivery.email.error})` : "") + "."}
            </div>
            <CopyField label="Candidate link" value={invite.inviteUrl} />
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs">How are the questions set?</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["fixed", "Fixed questions", "The AI asks exactly your list, with smart follow-ups."],
                    ["dynamic", "AI decides live", "The AI picks topics from the objective and earlier rounds."],
                  ] as const
                ).map(([m, title, text]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={cn("rounded-lg border p-3 text-left text-sm transition-colors", mode === m ? "border-primary bg-primary/5" : "hover:border-primary/40")}
                  >
                    <div className="font-medium">{title}</div>
                    <div className="text-xs text-muted-foreground">{text}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Objective for this round (optional)</Label>
              <Textarea value={objective} onChange={(e) => setObjective(e.target.value)} rows={3} placeholder="e.g. Go deep on system design and caching" />
            </div>

            <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
              <div className="space-y-1">
                <Label className="text-xs">Link valid for (days)</Label>
                <Input type="number" min={1} max={60} value={days} onChange={(e) => setDays(Math.max(1, Math.min(60, Number(e.target.value) || 7)))} />
              </div>
            </div>

            {mode === "fixed" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[220px] flex-1 space-y-1">
                    <Label className="text-xs">Ask AI to draft from earlier rounds</Label>
                    <Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Optional: e.g. focus on weak SQL answers" />
                  </div>
                  <Button
                    variant="outline"
                    disabled={draft.isLoading}
                    onClick={() => roundId && draft.mutate({ roundId, instruction, history: [], durationMin: 30 })}
                  >
                    {draft.isLoading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
                    Draft with AI
                  </Button>
                </div>
                <TemplatePicker value={templateId} onChange={setTemplateId} onImport={importTemplate} />
                <div className="space-y-2">
                  <Label className="text-xs">Questions</Label>
                  <PlanEditor plan={plan} onChange={setPlan} />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={sendEmail} onCheckedChange={(v) => setSendEmail(v === true)} />
              Email the candidate their link
            </label>
          </div>
        )}

        {roundId && !invite && (
          <div className="flex items-center justify-end gap-2 border-t px-6 py-3">
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                if (await persist()) onOpenChange(false);
              }}
            >
              Save as draft
            </Button>
            <Button
              disabled={busy || (mode === "fixed" && clean.length === 0)}
              onClick={async () => {
                if (await persist()) send.mutate({ roundId, sendEmail });
              }}
            >
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
              Save and send invite
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
