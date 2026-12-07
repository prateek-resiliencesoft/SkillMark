"use client";

import { PlanEditor } from "@/components/round-two/plan-editor";
import { TemplatePicker } from "@/components/rounds/ai-round-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import type { QuestionPlanItem } from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Loader2, Send } from "lucide-react";
import { useState } from "react";
import { useRoundDecision } from "./use-round-decision";
import type { PipelineCandidate } from "./parts";

type Mode = "fixed" | "dynamic";
type Failure = { name: string; error: string };

/** Act on several selected candidates at once: decide finished rounds, or add the same AI round. */
export function BulkPane({
  candidates,
  onClear,
}: {
  candidates: PipelineCandidate[];
  onClear: () => void;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState("");
  const [tell, setTell] = useState(false);
  const [mode, setMode] = useState<Mode>("fixed");
  const [objective, setObjective] = useState("");
  const [days, setDays] = useState(7);
  const [plan, setPlan] = useState<QuestionPlanItem[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [failures, setFailures] = useState<Failure[]>([]);

  const { decide, busy } = useRoundDecision(() => setRejecting(false));

  const decidable = candidates.filter((c) => c.state === "decide" && c.latest?.id);
  const addable = candidates.filter((c) => c.state === "ready" && c.canAdd);
  const cleanPlan = plan.filter((q) => q.text.trim());

  const bulkAdd = trpc.rounds.bulkAddAi.useMutation({
    onSuccess: ({ results }) => {
      void utils.rounds.pipeline.invalidate();
      void utils.rounds.timeline.invalidate();
      void utils.rounds.queue.invalidate();
      void utils.rounds.list.invalidate();
      const byId = new Map(candidates.map((c) => [c.id, c.name]));
      const bad = results.filter((r) => !r.ok);
      setFailures(bad.map((r) => ({ name: byId.get(r.candidateId) ?? "Candidate", error: r.error ?? "Failed" })));
      toast({ title: `AI round sent to ${results.length - bad.length} of ${results.length}` });
      if (bad.length === 0) onClear();
    },
    onError: (err) => toast({ title: "Couldn't add the round", description: err.message, variant: "destructive" }),
  });

  const roundIds = decidable.map((c) => c.latest?.id as string);
  const subject = `${decidable.length} candidate${decidable.length === 1 ? "" : "s"}`;
  const skipped = candidates.length - decidable.length;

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
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">{candidates.length} selected</h2>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">{candidates.map((c) => c.name).join(", ")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onClear}>
          Clear selection
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <section aria-label="Decide" className="space-y-3 rounded-lg border p-4">
          <div>
            <h3 className="text-sm font-semibold">Decide on finished rounds</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {decidable.length === 0
                ? "None of the selected candidates is waiting for a decision."
                : `Applies to ${decidable.length} of ${candidates.length}${skipped ? `. The other ${skipped} aren't waiting for a decision and stay as they are.` : "."}`}
            </p>
          </div>
          {decidable.length > 0 &&
            (rejecting ? (
              <div className="space-y-3">
                <Textarea
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                  rows={3}
                  aria-label="Reason"
                  placeholder="Optional reason. Kept on file; included in the message only if you tell the candidates."
                />
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={tell} onCheckedChange={(v) => setTell(v === true)} />
                  Tell the candidates (email and WhatsApp)
                </label>
                <div className="flex gap-2">
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() => decide({ roundIds, decision: "rejected", reason: why, notifyCandidate: tell, subject })}
                  >
                    Reject {decidable.length}
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => setRejecting(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => decide({ roundIds, decision: "approved", subject })}>
                  Approve {decidable.length}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => decide({ roundIds, decision: "hold", subject })}>
                  Hold
                </Button>
                <Button variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setRejecting(true)}>
                  Reject
                </Button>
              </div>
            ))}
        </section>

        <section aria-label="Add an AI round" className="space-y-4 rounded-lg border p-4">
          <div>
            <h3 className="text-sm font-semibold">Add the same AI round</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {addable.length === 0
                ? "None of the selected candidates is ready for a next round."
                : `Applies to ${addable.length} of ${candidates.length}. Manual rounds need a time and a panel per candidate, so add those one at a time.`}
            </p>
          </div>
          {addable.length > 0 && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["fixed", "Fixed questions", "Everyone gets the same list."],
                    ["dynamic", "AI decides live", "The AI picks topics per candidate."],
                  ] as const
                ).map(([m, title, text]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    aria-pressed={mode === m}
                    className={cn("rounded-lg border p-3 text-left text-sm transition-colors", mode === m ? "border-primary bg-primary/5" : "hover:border-primary/40")}
                  >
                    <div className="font-medium">{title}</div>
                    <div className="text-xs text-muted-foreground">{text}</div>
                  </button>
                ))}
              </div>
              <div className="space-y-1">
                <Label htmlFor="bulk-objective" className="text-xs">
                  Objective (optional)
                </Label>
                <Textarea id="bulk-objective" value={objective} onChange={(e) => setObjective(e.target.value)} rows={2} placeholder="e.g. Go deep on system design" />
              </div>
              <div className="w-36 space-y-1">
                <Label htmlFor="bulk-days" className="text-xs">
                  Link valid for (days)
                </Label>
                <Input id="bulk-days" type="number" min={1} max={60} value={days} onChange={(e) => setDays(Math.max(1, Math.min(60, Number(e.target.value) || 7)))} />
              </div>
              {mode === "fixed" && (
                <div className="space-y-3">
                  <TemplatePicker value={templateId} onChange={setTemplateId} onImport={importTemplate} />
                  <div className="space-y-2">
                    <Label className="text-xs">Questions</Label>
                    <PlanEditor plan={plan} onChange={setPlan} />
                  </div>
                </div>
              )}
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={sendEmail} onCheckedChange={(v) => setSendEmail(v === true)} />
                Email each candidate their link
              </label>
              <Button
                disabled={bulkAdd.isLoading || (mode === "fixed" && cleanPlan.length === 0)}
                onClick={() => {
                  setFailures([]);
                  bulkAdd.mutate({
                    candidateIds: addable.map((c) => c.id),
                    aiMode: mode,
                    objective,
                    questionPlan: mode === "fixed" ? cleanPlan : [],
                    expiresInDays: days,
                    sendEmail,
                  });
                }}
              >
                {bulkAdd.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Send to {addable.length}
              </Button>
              {failures.length > 0 && (
                <div role="alert" className="space-y-1 rounded-md border border-destructive/40 p-3 text-sm">
                  <p className="font-medium">{failures.length} didn&apos;t go through</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                    {failures.map((f, i) => (
                      <li key={i}>
                        {f.name}: {f.error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
