"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { StateLabel, ago, scoreText, type PipelineCandidate, type PipelineData } from "./parts";

type Tab = "active" | "finished";
type Sort = "newest" | "score" | "waiting";

const GROUPS: { id: PipelineCandidate["group"]; title: string }[] = [
  { id: "needs_action", title: "Needs action" },
  { id: "in_progress", title: "In progress" },
  { id: "on_hold", title: "On hold" },
  { id: "finished", title: "Finished" },
];

const SELECT = "h-9 w-full rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function compare(sort: Sort) {
  return (a: PipelineCandidate, b: PipelineCandidate) => {
    if (sort === "score") return (b.combinedScore ?? -1) - (a.combinedScore ?? -1);
    if (sort === "waiting") return Date.parse(a.since ?? a.approvedAt) - Date.parse(b.since ?? b.approvedAt);
    return Date.parse(b.approvedAt) - Date.parse(a.approvedAt);
  };
}

export function CandidateList({
  data,
  selectedId,
  onSelect,
  checked,
  onCheckedChange,
}: {
  data: PipelineData;
  selectedId: string | null;
  onSelect: (id: string) => void;
  checked: Set<string>;
  onCheckedChange: (ids: string[], on: boolean) => void;
}) {
  const [tab, setTab] = useState<Tab>("active");
  const [q, setQ] = useState("");
  const [interviewId, setInterviewId] = useState("");
  const [round, setRound] = useState("");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState<Sort>("newest");

  const rounds = useMemo(() => [...new Set(data.candidates.map((c) => c.currentRound))].sort((a, b) => a - b), [data.candidates]);
  const finishedCount = data.candidates.filter((c) => c.group === "finished").length;
  const filtering = !!(q || interviewId || round || kind);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return data.candidates
      .filter((c) => (tab === "finished") === (c.group === "finished"))
      .filter((c) => !needle || c.name.toLowerCase().includes(needle))
      .filter((c) => !interviewId || c.interviewId === interviewId)
      .filter((c) => !round || c.currentRound === Number(round))
      .filter((c) => !kind || c.latest?.kind === kind)
      .sort(compare(sort));
  }, [data.candidates, tab, q, interviewId, round, kind, sort]);

  const clear = () => {
    setQ("");
    setInterviewId("");
    setRound("");
    setKind("");
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b p-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="active">Active</TabsTrigger>
            <TabsTrigger value="finished">Finished{finishedCount ? ` (${finishedCount})` : ""}</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search by name" className="h-9 pl-8" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {data.interviews.length > 1 && (
            <select aria-label="Interview" className={cn(SELECT, "col-span-2")} value={interviewId} onChange={(e) => setInterviewId(e.target.value)}>
              <option value="">All interviews</option>
              {data.interviews.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Current round" className={SELECT} value={round} onChange={(e) => setRound(e.target.value)}>
            <option value="">Any round</option>
            {rounds.map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "Round 1 only" : `In round ${n}`}
              </option>
            ))}
          </select>
          <select aria-label="Round type" className={SELECT} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Manual or AI</option>
            <option value="manual">Manual</option>
            <option value="ai">AI</option>
          </select>
          <select aria-label="Sort" className={cn(SELECT, "col-span-2")} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="newest">Newest first</option>
            <option value="score">Best combined score</option>
            <option value="waiting">Waiting longest</option>
          </select>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <div className="space-y-2 p-6 text-center text-sm text-muted-foreground">
            <p>{filtering ? "No candidates match these filters." : tab === "finished" ? "No rejected candidates." : "Nothing here yet."}</p>
            {filtering && (
              <Button variant="outline" size="sm" onClick={clear}>
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          GROUPS.map((g) => {
            const rows = visible.filter((c) => c.group === g.id);
            if (!rows.length) return null;
            const ids = rows.map((c) => c.id);
            const n = ids.filter((id) => checked.has(id)).length;
            return (
              <section key={g.id} aria-label={g.title}>
                <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-muted/60 px-3 py-1.5 backdrop-blur">
                  <Checkbox
                    aria-label={`Select all in ${g.title}`}
                    checked={n === 0 ? false : n === ids.length ? true : "indeterminate"}
                    onCheckedChange={(v) => onCheckedChange(ids, v === true)}
                  />
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {g.title} <span className="font-normal tabular-nums">{rows.length}</span>
                  </h3>
                </div>
                <ul className="divide-y">
                  {rows.map((c) => (
                    <li key={c.id} className={cn("flex items-start gap-2 px-3 py-2.5", selectedId === c.id && "bg-muted")}>
                      <Checkbox className="mt-1" aria-label={`Select ${c.name}`} checked={checked.has(c.id)} onCheckedChange={(v) => onCheckedChange([c.id], v === true)} />
                      <button
                        type="button"
                        onClick={() => onSelect(c.id)}
                        aria-current={selectedId === c.id ? "true" : undefined}
                        className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</span>
                          <span className="shrink-0 text-sm tabular-nums">{scoreText(c.combinedScore)}</span>
                        </span>
                        <span className="mt-0.5 flex items-center gap-2">
                          <StateLabel state={c.state} label={c.label} className="flex-1" />
                          <span className="shrink-0 text-xs text-muted-foreground">{ago(c.since ?? c.approvedAt)}</span>
                        </span>
                        {data.interviews.length > 1 && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{c.interviewTitle}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
