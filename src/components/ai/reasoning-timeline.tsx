"use client";

import { DottedThinkingOrb } from "@/components/ui/ai-thinking-orb";
import { ThinkingState, type TraceNode } from "@/components/ui/ai-agent-response";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FLOW_LABELS, type AiFlow, type AiRunView, type ReasoningStep } from "@/lib/ai/graph/types";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileSearch,
  Gauge,
  Mic,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

function fmtMs(ms?: number): string {
  if (ms === undefined) return "";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** Our own icon per kind of step, picked from the step's node name / label. */
const STEP_ICONS: Array<[RegExp, LucideIcon]> = [
  [/parse|extract|read|cv|resume|document|upload/i, FileSearch],
  [/search|retriev|lookup|find|fetch|knowledge|docs?/i, Search],
  [/score|rate|grade|rank|evaluat|assess|screen/i, Gauge],
  [/valid|check|verify|guard|safe|integrity|cheat/i, ShieldCheck],
  [/transcri|speech|voice|stt|audio/i, Mic],
  [/draft|write|compose|summar|report|generate|plan|question/i, PenLine],
];

function stepIcon(step: ReasoningStep): LucideIcon {
  if (step.status === "error") return AlertTriangle;
  const hay = `${step.node} ${step.label}`;
  return STEP_ICONS.find(([re]) => re.test(hay))?.[1] ?? (step.status === "done" ? BadgeCheck : Sparkles);
}

const NODE_STATUS: Record<ReasoningStep["status"], NonNullable<TraceNode["status"]>> = {
  running: "running",
  done: "completed",
  error: "failed",
  skipped: "pending",
};

/** Split model reasoning into short readable lines for the thought chip. */
function thoughtLines(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 60)
    .map((l) => (l.length > 400 ? `${l.slice(0, 399)}…` : l));
}

/** One AI step → rail chip(s): the step itself, plus its reasoning as a chip right after. */
export function stepsToNodes(steps: ReasoningStep[]): TraceNode[] {
  const nodes: TraceNode[] = [];
  for (const s of steps) {
    const meta = [
      s.status === "skipped" ? "Skipped" : "",
      s.ms !== undefined ? `Took ${fmtMs(s.ms)}` : "",
      s.tokens ? `${s.tokens.toLocaleString()} tokens` : "",
      s.models?.length ? s.models.join(", ") : "",
    ].filter(Boolean);
    nodes.push({
      id: s.id,
      type: "step",
      primary: s.label,
      secondary: s.detail,
      status: NODE_STATUS[s.status],
      icon: stepIcon(s),
      details: [
        ...(s.detail ? [{ text: s.detail, tone: s.status === "error" ? ("error" as const) : ("ctx" as const) }] : []),
        ...(meta.length ? [{ text: meta.join(" · "), tone: "muted" as const }] : []),
      ],
    });
    if (s.thinking?.trim()) {
      nodes.push({
        id: `${s.id}:why`,
        type: "reasoning",
        primary: "Why it did this",
        sentences: thoughtLines(s.thinking),
        durationSeconds: s.ms !== undefined ? s.ms / 1000 : undefined,
        status: NODE_STATUS[s.status],
      });
    }
  }
  return nodes;
}

/** A plain-language line about where the run is, shown under the title. */
function progressLine(steps: ReasoningStep[]): string {
  const running = [...steps].reverse().find((s) => s.status === "running");
  if (running) return `${running.label}…`;
  const failed = steps.find((s) => s.status === "error");
  if (failed) return `Stopped at “${failed.label}”`;
  const done = steps.filter((s) => s.status === "done").length;
  const skipped = steps.filter((s) => s.status === "skipped").length;
  return `Finished ${done} ${done === 1 ? "step" : "steps"}${skipped ? `, skipped ${skipped}` : ""}`;
}

/** Live or historical timeline of what an AI flow did, step by step. */
export function ReasoningTimeline({
  steps,
  title = "How the AI got here",
  icon,
  traceUrl,
  className,
  collapsible = false,
  defaultOpen = true,
}: {
  steps: ReasoningStep[];
  title?: string;
  icon?: ReactNode;
  traceUrl?: string | null;
  className?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!steps.length) return null;
  const running = steps.some((s) => s.status === "running");
  const hasError = steps.some((s) => s.status === "error");
  const tokens = steps.reduce((n, s) => n + (s.tokens ?? 0), 0);
  const ms = steps.reduce((n, s) => n + (s.ms ?? 0), 0);
  const meta = [fmtMs(ms), tokens ? `${tokens.toLocaleString()} tokens` : ""].filter(Boolean).join(" · ");
  return (
    <div className={cn("rounded-xl border bg-card/50 p-3", className)}>
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          disabled={!collapsible}
          aria-expanded={collapsible ? open : undefined}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 items-center gap-2 text-left disabled:cursor-default"
        >
          {collapsible && (open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />)}
          {icon ?? <DottedThinkingOrb state={running ? "thinking" : hasError ? "error" : "idle"} size={20} stageIndex={steps.length} />}
          <span className="min-w-0">
            <span className="block line-clamp-2 break-words text-[13px] font-semibold leading-tight">{title}</span>
            <span className={cn("block truncate text-xs leading-snug", hasError && !running ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
              {progressLine(steps)}
            </span>
          </span>
        </button>
        <div className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
          {!running && meta && <span className="tabular-nums">{meta}</span>}
          {traceUrl && (
            <a href={traceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              View in Langfuse <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
      {open && (
        <div className="mt-2">
          <ThinkingState nodes={stepsToNodes(steps)} live={running} hideHeader autoPlay={false} />
        </div>
      )}
    </div>
  );
}

function RunCard({ run, defaultOpen }: { run: AiRunView; defaultOpen: boolean }) {
  return (
    <ReasoningTimeline
      steps={run.steps}
      traceUrl={run.traceUrl}
      collapsible
      defaultOpen={defaultOpen}
      title={`${FLOW_LABELS[run.flow] ?? run.flow} · ${new Date(run.startedAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}${run.status === "error" ? " · failed" : ""}`}
    />
  );
}

/** Saved reasoning runs for a round 2 or round 1 session. */
export function AiRunHistory({
  subjectType,
  subjectId,
  flows,
  limit = 5,
  emptyText,
  className,
  live = false,
}: {
  subjectType: "round_two" | "session";
  subjectId: string;
  flows?: AiFlow[];
  limit?: number;
  emptyText?: string;
  className?: string;
  /** Poll while a run is in progress. */
  live?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const q = trpc.aiRuns.forSubject.useQuery(
    { subjectType, subjectId, flows, limit: showAll ? 50 : limit },
    {
      staleTime: 15_000,
      keepPreviousData: true,
      refetchInterval: (data) => {
        if (!live) return false;
        const runs = data?.runs ?? [];
        const busy = runs.some((r) => r.status === "running");
        return busy ? 5_000 : false;
      },
    },
  );
  const runs = q.data?.runs ?? [];
  if (q.isLoading) return null;
  if (!runs.length) return emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null;
  return (
    <div className={cn("space-y-2", className)}>
      {runs.map((r, i) => (
        <RunCard key={r.id} run={r} defaultOpen={i === 0} />
      ))}
      {!showAll && runs.length >= limit && (
        <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
          Show older runs
        </Button>
      )}
      {q.data?.canSeeTraces && !runs.some((r) => r.traceUrl) && (
        <Badge variant="outline" className="text-[11px] font-normal">
          Set LANGFUSE_PUBLIC_URL and LANGFUSE_PROJECT_ID to link runs to Langfuse traces
        </Badge>
      )}
    </div>
  );
}
