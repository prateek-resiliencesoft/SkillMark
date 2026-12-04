"use client";

import { CopyField } from "@/components/round-two/create-round-two-sheet";
import { RoundKindBadge, RoundStatusBadge } from "@/components/rounds/next-rounds-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { scoreText, type TimelineData } from "./parts";

const DECISION = {
  approved: { label: "Approved", className: "border-green-600 text-green-700 dark:text-green-400" },
  rejected: { label: "Rejected", className: "border-red-600 text-red-700 dark:text-red-400" },
  hold: { label: "On hold", className: "border-amber-600 text-amber-700 dark:text-amber-400" },
} as const;

/** Every round of one candidate, oldest first. The newest is open; older ones fold down to one line. */
export function RoundTimeline({
  timeline,
  canManage,
  onContinueAiDraft,
  onContinueManualDraft,
}: {
  timeline: TimelineData;
  canManage: boolean;
  onContinueAiDraft: (roundId: string) => void;
  onContinueManualDraft: () => void;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const rounds = timeline.rounds;
  const newest = rounds[rounds.length - 1]?.roundNumber;

  const refresh = () => {
    void utils.rounds.timeline.invalidate();
    void utils.rounds.pipeline.invalidate();
    void utils.rounds.queue.invalidate();
    void utils.rounds.list.invalidate();
  };
  const fail = (title: string) => (err: { message: string }) => toast({ title, description: err.message, variant: "destructive" });
  const remove = trpc.rounds.cancelAi.useMutation({ onSuccess: refresh, onError: fail("Couldn't remove the round") });
  const extend = trpc.rounds.extendAiInvite.useMutation({ onSuccess: refresh, onError: fail("Couldn't extend the link") });

  return (
    <ol className="divide-y rounded-lg border bg-card">
      {rounds.map((r) => {
        const expanded = open[r.roundNumber] ?? r.roundNumber === newest;
        const hasBody = !!(r.summary || r.strengths.length || r.concerns.length || r.inviteUrl || r.id);
        const reportHref =
          r.roundNumber === 1 && r.sessionId
            ? `/interviews/${timeline.interviewId}/results?session=${r.sessionId}`
            : r.kind === "ai" && r.sessionId
              ? `/interviews/${r.aiInterviewId ?? timeline.interviewId}/results?session=${r.sessionId}`
              : null;
        return (
          <li key={r.id ?? "r1"} className="p-3">
            <button
              type="button"
              aria-expanded={expanded}
              disabled={!hasBody}
              onClick={() => setOpen((o) => ({ ...o, [r.roundNumber]: !expanded }))}
              className="flex w-full flex-wrap items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RoundKindBadge roundNumber={r.roundNumber} kind={r.kind} />
              <RoundStatusBadge status={r.status} />
              {r.decision !== "none" && (
                <Badge variant="outline" className={cn("w-fit", DECISION[r.decision].className)}>
                  {DECISION[r.decision].label}
                </Badge>
              )}
              <span className="ml-auto flex items-center gap-2 text-sm">
                <span className={cn("tabular-nums", r.score == null ? "text-muted-foreground" : "font-semibold")}>{scoreText(r.score)}</span>
                {hasBody && <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", expanded && "rotate-180")} aria-hidden />}
              </span>
            </button>

            {expanded && (
              <div className="mt-3 space-y-3 text-sm">
                {r.summary && <p className="max-w-[72ch] whitespace-pre-line text-muted-foreground">{r.summary}</p>}
                {(r.strengths.length > 0 || r.concerns.length > 0) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {r.strengths.length > 0 && (
                      <div>
                        <p className="text-xs font-medium">Strengths</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                          {r.strengths.slice(0, 4).map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {r.concerns.length > 0 && (
                      <div>
                        <p className="text-xs font-medium">Concerns</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                          {r.concerns.slice(0, 4).map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
                {r.decision === "rejected" && r.decisionReason && <p className="text-xs text-muted-foreground">Reason: {r.decisionReason}</p>}
                {r.inviteUrl && r.status === "invited" && (
                  <CopyField label={`Candidate link${r.expiresAt ? ` (expires ${new Date(r.expiresAt).toLocaleDateString()})` : ""}`} value={r.inviteUrl} />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {reportHref && (
                    <Button size="sm" variant="outline" asChild>
                      <Link href={reportHref}>Open report</Link>
                    </Button>
                  )}
                  {r.kind === "manual" && r.roundTwoId && (
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/round-two/${r.roundTwoId}`}>Open interview</Link>
                    </Button>
                  )}
                  {canManage && r.id && r.status === "draft" && (
                    <Button size="sm" variant="outline" onClick={() => (r.kind === "ai" ? onContinueAiDraft(r.id as string) : onContinueManualDraft())}>
                      Continue draft
                    </Button>
                  )}
                  {canManage && r.kind === "ai" && r.id && (r.status === "invited" || r.status === "expired") && (
                    <Button size="sm" variant="outline" disabled={extend.isLoading} onClick={() => extend.mutate({ roundId: r.id as string, days: 7 })}>
                      Extend link 7 days
                    </Button>
                  )}
                  {canManage && r.kind === "ai" && r.id && ["draft", "invited", "expired", "cancelled"].includes(r.status) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={remove.isLoading}
                      onClick={() => remove.mutate({ roundId: r.id as string })}
                    >
                      Remove round
                    </Button>
                  )}
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
