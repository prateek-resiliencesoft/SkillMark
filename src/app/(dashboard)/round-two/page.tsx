"use client";

import { useProject } from "@/components/project-provider";
import { BulkPane } from "@/components/rounds/pipeline/bulk-pane";
import { CandidateList } from "@/components/rounds/pipeline/candidate-list";
import { CandidatePane } from "@/components/rounds/pipeline/candidate-pane";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { useMemo, useState } from "react";

export default function NextRoundsPage() {
  const { currentProject } = useProject();
  const projectId = currentProject?.id;
  const q = trpc.rounds.pipeline.useQuery(
    { projectId: projectId ?? "" },
    {
      enabled: !!projectId,
      staleTime: 15_000,
      refetchInterval: (d) => (d?.candidates.some((c) => c.state === "live" || c.state === "report") ? 20_000 : false),
    },
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  /** Below `lg` the list and the detail show one at a time. */
  const [detailOpen, setDetailOpen] = useState(false);

  const data = q.data;
  const byId = useMemo(() => new Map((data?.candidates ?? []).map((c) => [c.id, c])), [data]);
  const selected = selectedId ? byId.get(selectedId) : undefined;
  const checkedCandidates = [...checked].map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c);

  const count = (g: string) => (data?.candidates ?? []).filter((c) => c.group === g).length;
  const needsAction = count("needs_action");

  const setCheckedIds = (ids: string[], on: boolean) => {
    const next = new Set(checked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setChecked(next);
    setBulk(next.size > 0);
  };
  const clearBulk = () => {
    setChecked(new Set());
    setBulk(false);
    setDetailOpen(false);
  };

  const showBulk = bulk && checkedCandidates.length > 0;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div>
        <h1 className="text-3xl font-bold">Next rounds</h1>
        <p className="text-sm text-muted-foreground">
          {data
            ? data.candidates.length === 0
              ? "Approved candidates show up here."
              : `${needsAction} need${needsAction === 1 ? "s" : ""} action · ${count("in_progress")} in progress · ${count("on_hold")} on hold`
            : "Decide on rounds and plan the next one for approved candidates."}
        </p>
      </div>

      {q.isError ? (
        <div role="alert" className="space-y-3 rounded-lg border p-6 text-sm">
          <p>Couldn&apos;t load candidates: {q.error.message}</p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </div>
      ) : q.isLoading || !data ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
          <div className="space-y-2 rounded-lg border p-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
          <Skeleton className="hidden h-96 w-full lg:block" />
        </div>
      ) : data.candidates.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          No approved candidates yet. Approve someone from Sessions and they will appear here for their next round.
        </div>
      ) : (
        <div className="grid h-[calc(100dvh-12rem)] min-h-[28rem] gap-4 lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
          <div className={cn("min-h-0 flex-col overflow-hidden rounded-lg border bg-card", detailOpen ? "hidden lg:flex" : "flex")}>
            <div className="min-h-0 flex-1">
              <CandidateList
                data={data}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setBulk(false);
                  setDetailOpen(true);
                }}
                checked={checked}
                onCheckedChange={setCheckedIds}
              />
            </div>
            {checked.size > 0 && (
              <div className="flex items-center gap-2 border-t bg-muted/40 px-3 py-2 lg:hidden">
                <span className="flex-1 text-sm">{checked.size} selected</span>
                <Button
                  size="sm"
                  onClick={() => {
                    setBulk(true);
                    setDetailOpen(true);
                  }}
                >
                  Review
                </Button>
              </div>
            )}
          </div>

          <div className={cn("min-h-0 overflow-hidden rounded-lg border bg-card", detailOpen ? "block" : "hidden lg:block")}>
            {showBulk ? (
              <BulkPane candidates={checkedCandidates} onClear={clearBulk} />
            ) : selected ? (
              <CandidatePane key={selected.id} candidate={selected} canManage={data.canManage} onBack={() => setDetailOpen(false)} />
            ) : (
              <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground">
                {needsAction > 0
                  ? `${needsAction} candidate${needsAction === 1 ? " needs" : "s need"} your action. Pick one from the list.`
                  : "Pick a candidate from the list."}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
