"use client";

import type { SessionRoundsState } from "@/components/session/session-rounds";
import type { SessionTabTone } from "@/lib/rounds/session-rounds";
import { cn } from "@/lib/utils";
import { AlertTriangle, ArrowRight, Loader2 } from "lucide-react";

const TONE: Record<SessionTabTone, string> = {
  neutral: "text-muted-foreground",
  info: "text-sky-700 dark:text-sky-400",
  live: "text-red-700 dark:text-red-400",
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-destructive",
};

/**
 * Round switcher for the session screen: one tab per round (Round 1 … Round N), with where the
 * candidate stands and what is next. Scrolls sideways when there are many rounds.
 */
export function RoundTabs({ state, className }: { state: SessionRoundsState; className?: string }) {
  const { tabs, active, setActive, loading, error, next, retry } = state;
  return (
    <nav aria-label="Rounds" className={cn("no-print flex flex-col gap-y-1 border-b sm:flex-row sm:items-end sm:gap-x-6", className)}>
      <div className="-mb-px min-w-0 flex-1 overflow-x-auto [scrollbar-width:thin]">
        <ul className="flex w-max gap-1" role="tablist">
          {tabs.map((t) => {
            const selected = t.round === active;
            return (
              <li key={t.round} role="presentation">
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActive(t.round)}
                  className={cn(
                    "flex items-baseline gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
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
                  {t.attention && !selected && <span className="h-1.5 w-1.5 self-center rounded-full bg-primary" aria-label="Needs attention" />}
                </button>
              </li>
            );
          })}
          {loading && (
            <li className="flex items-center px-2 text-xs text-muted-foreground">
              <Loader2 className="mr-1 h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden /> Loading rounds
            </li>
          )}
          {error && (
            <li className="flex items-center gap-1.5 px-2 text-xs text-destructive" role="alert">
              <AlertTriangle className="h-3 w-3" aria-hidden /> Rounds didn&apos;t load.
              <button type="button" className="underline" onClick={retry}>
                Retry
              </button>
            </li>
          )}
        </ul>
      </div>
      <p className="flex shrink-0 items-center gap-1.5 pb-2.5 text-sm">
        <ArrowRight className="h-3.5 w-3.5 text-primary" aria-hidden />
        <span className="text-muted-foreground">Next:</span> <span className="font-medium">{next}</span>
      </p>
    </nav>
  );
}
