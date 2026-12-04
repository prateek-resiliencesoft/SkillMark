"use client";

import { formatInstantDdMm } from "@/lib/date-time-picker";
import { useProject } from "@/components/project-provider";
import { CreateRoundTwoSheet } from "@/components/round-two/create-round-two-sheet";
import { RecommendationBadge, RoundTwoStatusBadge } from "@/components/round-two/status-badge";
import { AiRoundSheet } from "@/components/rounds/ai-round-sheet";
import { AddNextRoundDialog, NextRoundsPanel, RoundKindBadge, RoundStatusBadge } from "@/components/rounds/next-rounds-panel";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { CalendarDays, EyeOff, Layers, Users, Video } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

function fmt(d: string | null | undefined) {
  return formatInstantDdMm(d) || "—";
}

export default function RoundTwoPage() {
  const { currentProject } = useProject();
  const projectId = currentProject?.id;
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const queue = trpc.rounds.queue.useQuery({ projectId: projectId ?? "" }, { enabled: !!projectId });
  const allRounds = trpc.rounds.list.useQuery({ projectId: projectId ?? "" }, { enabled: !!projectId, staleTime: 15_000 });
  const rounds = trpc.roundTwo.list.useQuery(
    { projectId: projectId ?? "" },
    {
      enabled: !!projectId,
      staleTime: 15_000,
      refetchInterval: (data) =>
        Array.isArray(data) &&
        data.some((r) => r.status === "live" || r.reportStatus === "pending" || r.reportStatus === "generating")
          ? 20_000
          : false,
    },
  );
  const dismiss = trpc.roundTwo.dismissFromWatchlist.useMutation({
    onSuccess: () => {
      void utils.roundTwo.watchlist.invalidate();
      void utils.rounds.queue.invalidate();
    },
    onError: (err) => toast({ title: "Failed", description: err.message, variant: "destructive" }),
  });
  type Target = { id: string; name: string; sessionId: string | null; roundNumber: number };
  const [addFor, setAddFor] = useState<Target | null>(null);
  const [manualDraftFor, setManualDraftFor] = useState<Target | null>(null);
  const [aiDraftFor, setAiDraftFor] = useState<(Target & { roundId: string }) | null>(null);
  const [panelFor, setPanelFor] = useState<{ id: string; name: string } | null>(null);

  const awaiting = (queue.data?.candidates ?? []).filter((c) => c.awaiting);
  const inFlight = (queue.data?.candidates ?? []).filter((c) => !c.awaiting);

  const manualRoundNumber = new Map(
    (allRounds.data ?? []).filter((r) => r.roundTwoId).map((r) => [r.roundTwoId as string, r.roundNumber]),
  );
  const aiRounds = (allRounds.data ?? []).filter((r) => r.kind === "ai");
  const interviewCount = (rounds.data?.length ?? 0) + aiRounds.length;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Next rounds</h1>
        <p className="text-muted-foreground">
          Add live panel or AI rounds for candidates you approved. Each round is gated on the previous decision.
        </p>
      </div>

      <Tabs defaultValue="watchlist">
        <TabsList>
          <TabsTrigger value="watchlist">Awaiting next round ({awaiting.length})</TabsTrigger>
          <TabsTrigger value="interviews">Interviews ({interviewCount})</TabsTrigger>
        </TabsList>

        <TabsContent value="watchlist" className="mt-4 space-y-3">
          {queue.isLoading ? (
            [0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)
          ) : awaiting.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center gap-2 py-14 text-center">
                <Users className="h-8 w-8 text-muted-foreground" />
                <p className="font-medium">No approved candidates waiting</p>
                <p className="max-w-md text-sm text-muted-foreground">
                  Approve a candidate on their round 1 report and they appear here, ready for the next round.
                </p>
              </CardContent>
            </Card>
          ) : (
            awaiting.map((c) => (
              <Card key={c.id}>
                <CardContent className="flex flex-wrap items-center gap-4 p-4">
                  <div className="min-w-[200px] flex-1">
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.interviewTitle} · approved {fmt(c.approvedAt)}
                    </p>
                  </div>
                  <div className="text-center">
                    <div className="text-lg font-semibold">{c.round1Score != null ? c.round1Score.toFixed(1) : "—"}</div>
                    <div className="text-[11px] text-muted-foreground">Round 1</div>
                  </div>
                  {c.latest && (
                    <div className="flex items-center gap-1.5">
                      <RoundKindBadge roundNumber={c.latest.roundNumber} kind={c.latest.kind} />
                      <RoundStatusBadge status={c.latest.status} />
                    </div>
                  )}
                  <div className="flex gap-2">
                    {c.sessionId && (
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/interviews/${c.interviewId}/results?session=${c.sessionId}`}>Round 1 report</Link>
                      </Button>
                    )}
                    {c.latest && (
                      <Button size="sm" variant="ghost" onClick={() => setPanelFor({ id: c.id, name: c.name })}>
                        <Layers className="mr-1.5 h-3.5 w-3.5" />
                        Rounds
                      </Button>
                    )}
                    <Button
                      size="sm"
                      onClick={() => {
                        const t = { id: c.id, name: c.name, sessionId: c.sessionId, roundNumber: c.nextRoundNumber };
                        if (c.latest?.status === "draft") {
                          if (c.latest.kind === "ai" && c.latest.id) setAiDraftFor({ ...t, roundId: c.latest.id });
                          else setManualDraftFor(t);
                        } else setAddFor(t);
                      }}
                    >
                      <Video className="mr-1.5 h-3.5 w-3.5" />
                      {c.latest?.status === "draft" ? "Continue draft" : `Add round ${c.nextRoundNumber}`}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Remove from watchlist"
                      disabled={dismiss.isLoading}
                      onClick={() => dismiss.mutate({ candidateId: c.id })}
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
          {inFlight.length > 0 && (
            <p className="pt-2 text-xs text-muted-foreground">
              {inFlight.length} approved candidate{inFlight.length === 1 ? " has" : "s have"} a round in progress or awaiting a decision; see the Interviews tab.
            </p>
          )}
        </TabsContent>

        <TabsContent value="interviews" className="mt-4 space-y-3">
          {rounds.isLoading ? (
            [0, 1].map((i) => <Skeleton key={i} className="h-20 w-full" />)
          ) : !interviewCount ? (
            <Card>
              <CardContent className="py-14 text-center text-sm text-muted-foreground">No next-round interviews yet.</CardContent>
            </Card>
          ) : (
            <>
            {aiRounds.map((r) => {
              const href = r.sessionId && r.aiInterviewId ? `/interviews/${r.aiInterviewId}/results?session=${r.sessionId}` : null;
              const body = (
                <Card className="transition-colors hover:border-primary/40">
                  <CardContent className="flex flex-wrap items-center gap-4 p-4">
                    <div className="min-w-[200px] flex-1">
                      <p className="font-semibold">{r.candidateName}</p>
                      <p className="text-xs text-muted-foreground">{r.title}</p>
                    </div>
                    <RoundKindBadge roundNumber={r.roundNumber} kind={r.kind} />
                    <RoundStatusBadge status={r.status} />
                    {r.score != null && <span className="text-sm font-semibold">{r.score.toFixed(1)}</span>}
                  </CardContent>
                </Card>
              );
              return href ? (
                <Link key={r.id} href={href} className="block">{body}</Link>
              ) : (
                <button key={r.id} type="button" className="block w-full text-left" onClick={() => setPanelFor({ id: r.candidateId, name: r.candidateName })}>{body}</button>
              );
            })}
            {rounds.data?.map((r) => (
              <Link key={r.id} href={`/round-two/${r.id}`} className="block">
                <Card className="transition-colors hover:border-primary/40">
                  <CardContent className="flex flex-wrap items-center gap-4 p-4">
                    <div className="min-w-[200px] flex-1">
                      <p className="font-semibold">{r.candidate.name}</p>
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <CalendarDays className="h-3.5 w-3.5" /> {fmt(r.scheduledAt)} · {r.durationMin} min · {r.title}
                      </p>
                    </div>
                    <RoundKindBadge roundNumber={manualRoundNumber.get(r.id) ?? 2} kind="manual" />
                    <RoundTwoStatusBadge status={r.status} />
                    {r.reportStatus === "ready" ? (
                      <RecommendationBadge value={r.recommendation} />
                    ) : r.reportStatus === "pending" || r.reportStatus === "generating" ? (
                      <span className="text-xs text-muted-foreground">Report generating…</span>
                    ) : null}
                  </CardContent>
                </Card>
              </Link>
            ))}
            </>
          )}
        </TabsContent>
      </Tabs>

      {addFor && (
        <AddNextRoundDialog
          open
          onOpenChange={(o) => !o && setAddFor(null)}
          candidateId={addFor.id}
          candidateName={addFor.name}
          sessionId={addFor.sessionId}
          roundNumber={addFor.roundNumber}
        />
      )}
      <CreateRoundTwoSheet
        open={!!manualDraftFor}
        onOpenChange={(o) => !o && setManualDraftFor(null)}
        candidateId={manualDraftFor?.id}
        sessionId={manualDraftFor?.sessionId ?? undefined}
        candidateName={manualDraftFor?.name}
      />
      {aiDraftFor && (
        <AiRoundSheet
          open
          onOpenChange={(o) => !o && setAiDraftFor(null)}
          candidateId={aiDraftFor.id}
          candidateName={aiDraftFor.name}
          roundId={aiDraftFor.roundId}
        />
      )}
      <Sheet open={!!panelFor} onOpenChange={(o) => !o && setPanelFor(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Rounds{panelFor ? ` · ${panelFor.name}` : ""}</SheetTitle>
          </SheetHeader>
          {panelFor && <div className="mt-4"><NextRoundsPanel candidateId={panelFor.id} candidateName={panelFor.name} /></div>}
        </SheetContent>
      </Sheet>
    </div>
  );
}
