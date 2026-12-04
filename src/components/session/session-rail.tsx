"use client";

import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export interface JumpItem {
  /** Section id, as given to `ReportSection` / `RCard`. */
  id: string;
  label: string;
}

function jumpTo(id: string) {
  const el = document.getElementById(`report-${id}`);
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/**
 * Side rail of the session screen: the decision stays in reach while the report scrolls, and the
 * sections of a long report are one click away. Not part of the report, so it is never exported.
 */
export function SessionRail({ decision, jump, className }: { decision?: ReactNode; jump: JumpItem[]; className?: string }) {
  return (
    <aside aria-label="Decision and report sections" className={cn("no-print space-y-6", className)}>
      {decision && (
        <section aria-labelledby="session-rail-decision">
          <h2 id="session-rail-decision" className="mb-2 text-sm font-semibold">
            Decision
          </h2>
          {decision}
        </section>
      )}
      {jump.length > 0 && (
        <nav aria-labelledby="session-rail-jump">
          <h2 id="session-rail-jump" className="mb-1 text-sm font-semibold">
            On this page
          </h2>
          <ul className="-mx-2">
            {jump.map((j) => (
              <li key={j.id}>
                <button
                  type="button"
                  onClick={() => jumpTo(j.id)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {j.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </aside>
  );
}
