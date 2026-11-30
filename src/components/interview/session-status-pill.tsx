"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { STATUS_LEGEND, STATUS_TONE_CLASS, type StatusDisplay } from "@/lib/session-status-display";
import { cn } from "@/lib/utils";
import { HelpCircle } from "lucide-react";

/** Colour-coded status badge with its explanation as a tooltip. Needs a TooltipProvider above it. */
export function StatusPill({ status, className }: { status: StatusDisplay; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          aria-label={`${status.label}: ${status.hint}`}
          className={cn("cursor-default whitespace-nowrap font-medium", STATUS_TONE_CLASS[status.tone], className)}
        >
          {status.tone === "live" && <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
          {status.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[260px] text-xs">
        {status.hint}
      </TooltipContent>
    </Tooltip>
  );
}

/** "Status guide" button: what every badge in the Round 1, Decision and Round 2 columns means. */
export function StatusLegend() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-10 gap-1.5">
          <HelpCircle className="h-4 w-4 text-muted-foreground" />
          Status guide
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[min(92vw,520px)] overflow-y-auto">
        <div className="space-y-4">
          {STATUS_LEGEND.map((group) => (
            <div key={group.column} className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.column}</div>
              <ul className="space-y-1">
                {group.items.map((s) => (
                  <li key={s.label} className="flex items-start gap-2 text-xs">
                    <Badge variant="outline" className={cn("shrink-0 whitespace-nowrap font-medium", STATUS_TONE_CLASS[s.tone])}>
                      {s.label}
                    </Badge>
                    <span className="pt-0.5 text-muted-foreground">{s.hint}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
