"use client";

import type { CandidateRoundsState } from "@/components/candidates/round-details";
import { nextAction, type TabTone } from "@/lib/round-details";
import { cn } from "@/lib/utils";
import { ArrowRight, Loader2 } from "lucide-react";

const TONE: Record<TabTone, string> = {
  neutral: "text-muted-foreground",
  info: "text-sky-700 dark:text-sky-400",
  live: "text-red-700 dark:text-red-400",
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-destructive",
};

/** Round switcher for the session screen: one tab per round, with where the candidate stands and what is next. */
export function RoundTabs({ state, className }: { state: CandidateRoundsState; className?: string }) {
  const { tabs, active, setActive, r1, r2, loading } = state;
  const next = nextAction(r1, r2);
  return (
    <nav aria-label="Rounds" className={cn("no-print flex flex-wrap items-end gap-x-6 gap-y-1 border-b", className)}>
      <ul className="flex flex-wrap gap-1">
        {tabs.map((t) => {
          const selected = t.round === active;
          return (
            <li key={t.round}>
              <button
                type="button"
                disabled={!t.available}
                aria-current={selected ? "page" : undefined}
                onClick={() => setActive(t.round)}
                className={cn(
                  "-mb-px flex items-baseline gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                  selected ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span>
                  {t.label} <span className="font-normal text-muted-foreground">{t.kind}</span>
                </span>
                <span className={cn("text-xs", TONE[t.tone])}>
                  {t.status}
                  {t.score ? ` ${t.score}` : ""}
                </span>
                {t.active && !selected && <span className="h-1.5 w-1.5 self-center rounded-full bg-primary" aria-label="Needs attention" />}
              </button>
            </li>
          );
        })}
        {loading && (
          <li className="flex items-center px-2 text-xs text-muted-foreground">
            <Loader2 className="mr-1 h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden /> Checking Round 2
          </li>
        )}
      </ul>
      <p className="ml-auto flex items-center gap-1.5 pb-2.5 text-sm">
        <ArrowRight className="h-3.5 w-3.5 text-primary" aria-hidden />
        <span className="text-muted-foreground">Next:</span> <span className="font-medium">{next.label}</span>
      </p>
    </nav>
  );
}
