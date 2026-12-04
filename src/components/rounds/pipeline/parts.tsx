"use client";

import type { PipelineState } from "@/lib/rounds/pipeline";
import { cn } from "@/lib/utils";
import type { AppRouter } from "@/server/routers/_app";
import type { inferRouterOutputs } from "@trpc/server";
import {
  AlertTriangle,
  CirclePause,
  CirclePlus,
  CircleX,
  ClipboardCheck,
  Clock,
  FileClock,
  Pencil,
  Radio,
  type LucideIcon,
} from "lucide-react";

type Out = inferRouterOutputs<AppRouter>["rounds"];
export type PipelineData = Out["pipeline"];
export type PipelineCandidate = PipelineData["candidates"][number];
export type TimelineData = Out["timeline"];
export type TimelineRoundData = TimelineData["rounds"][number];

export const STATE_META: Record<PipelineState, { icon: LucideIcon; tone: string }> = {
  live: { icon: Radio, tone: "text-red-600 dark:text-red-400" },
  decide: { icon: ClipboardCheck, tone: "text-amber-700 dark:text-amber-400" },
  report: { icon: FileClock, tone: "text-amber-700 dark:text-amber-400" },
  stalled: { icon: AlertTriangle, tone: "text-destructive" },
  draft: { icon: Pencil, tone: "text-muted-foreground" },
  ready: { icon: CirclePlus, tone: "text-primary" },
  in_progress: { icon: Clock, tone: "text-muted-foreground" },
  hold: { icon: CirclePause, tone: "text-amber-700 dark:text-amber-400" },
  rejected: { icon: CircleX, tone: "text-muted-foreground" },
};

export function StateLabel({ state, label, className }: { state: PipelineState; label: string; className?: string }) {
  const { icon: Icon, tone } = STATE_META[state];
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs font-medium", tone, className)}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function scoreText(n: number | null | undefined): string {
  return typeof n === "number" ? n.toFixed(1) : "—";
}

/** "today", "3d", "5w": how long ago, for the waiting column. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const days = Math.floor((now - Date.parse(iso)) / 86_400_000);
  if (!Number.isFinite(days) || days < 1) return "today";
  if (days < 14) return `${days}d`;
  if (days < 90) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}
