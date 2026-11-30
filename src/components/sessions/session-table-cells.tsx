"use client";

/**
 * Status / Round / Decision cells shared by the All Sessions table (/sessions) and the
 * per-interview Sessions table, so both render the same badges.
 */

import { ExpiredBadge } from "@/components/candidates/extend-expiry-dialog";
import { QuitEarlyBadge } from "@/components/candidates/quit-early-badge";
import { RoundTwoStatusBadge } from "@/components/round-two/status-badge";
import { Badge } from "@/components/ui/badge";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { Eye, FileUser, Pencil } from "lucide-react";
import type { ReactNode } from "react";

export function getSessionBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "COMPLETED":
    case "Completed":
    case "已完成":
      return "default";
    case "IN_PROGRESS":
    case "In Progress":
    case "Opened link":
    case "Setting up":
    case "进行中":
    case "已打开链接":
    case "准备中":
      return "outline";
    case "ABANDONED":
    case "Abandoned":
    case "DISQUALIFIED":
    case "Disqualified":
    case "已放弃":
    case "已取消资格":
      return "destructive";
    default:
      return "secondary";
  }
}

/** Optional hover explanation; renders the child unchanged when there is no hint. */
function WithHint({ hint, children }: { hint?: string | null; children: ReactNode }) {
  if (!hint) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex cursor-default flex-col items-start gap-0.5">{children}</div>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[260px] text-xs">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Status column. With a current Round 2 (`r2Status`): "R2" + Round 2 badge, then "R1 · <label>".
 * Otherwise the Round 1 badge with Quit early / Expired tags under it. `children` go last.
 */
export function SessionStatusCell({
  r1Label,
  session,
  linkExpired = false,
  r2Status,
  r1Short = "R1",
  r2Short = "R2",
  quitEarlyLabel,
  hint,
  children,
}: {
  r1Label: string;
  session: { status?: string | null; endReason?: string | null } | null | undefined;
  linkExpired?: boolean;
  r2Status?: string | null;
  r1Short?: string;
  r2Short?: string;
  quitEarlyLabel?: string;
  hint?: string | null;
  children?: ReactNode;
}) {
  if (r2Status) {
    return (
      <div className="flex flex-col items-start gap-0.5">
        <WithHint hint={hint}>
          <span className="inline-flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">{r2Short}</span>
            <RoundTwoStatusBadge status={r2Status} />
          </span>
          <span className="text-[10px] text-muted-foreground">
            {r1Short} · {r1Label}
          </span>
        </WithHint>
        {children}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-0.5">
      <WithHint hint={hint}>
        <Badge variant={getSessionBadgeVariant(r1Label)} className="whitespace-nowrap">
          {r1Label}
        </Badge>
      </WithHint>
      <QuitEarlyBadge session={session} label={quitEarlyLabel} />
      {linkExpired && <ExpiredBadge />}
      {children}
    </div>
  );
}

/** Round column: "Round 1" chip, plus a "Round 2" chip (a link when `round2Href` is given). */
export function RoundChipsCell({
  hasRound2,
  round1Label = "Round 1",
  round2Label = "Round 2",
  round2Href,
}: {
  hasRound2: boolean;
  round1Label?: string;
  round2Label?: string;
  round2Href?: string | null;
}) {
  // Round 2 chip only for people allowed to manage Round 2 (owner-controlled).
  const { can } = useOrgPermissions();
  const showRound2 = hasRound2 && can("round2.manage", false);
  const r2Chip = (
    <Badge
      variant="outline"
      className={cn(
        "whitespace-nowrap border-primary/40 text-xs font-normal text-primary",
        round2Href && "hover:bg-primary/10",
      )}
    >
      {round2Label}
    </Badge>
  );
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Badge variant="outline" className="whitespace-nowrap text-xs font-normal">
        {round1Label}
      </Badge>
      {showRound2 &&
        (round2Href ? (
          <Link href={round2Href} onClick={(e) => e.stopPropagation()} title="Open Round 2" aria-label="Open Round 2">
            {r2Chip}
          </Link>
        ) : (
          r2Chip
        ))}
    </div>
  );
}

export type ReviewOutcome = "approved" | "rejected" | "put_aside" | "followup_sent" | null;

/** Decision column: coloured outline badge, "-" when there is no decision. */
export function DecisionCell({ review, label }: { review: ReviewOutcome; label: string }) {
  if (!review || review === "followup_sent") {
    return <span className="text-muted-foreground">-</span>;
  }
  return (
    <Badge
      variant="outline"
      className={cn(
        "whitespace-nowrap",
        review === "approved" && "border-green-600 text-green-700",
        review === "rejected" && "border-red-600 text-red-700",
        review === "put_aside" && "border-amber-600 text-amber-700",
      )}
    >
      {label}
    </Badge>
  );
}

/**
 * Row action icons shared by both sessions tables, so each action is recognisable at a glance:
 * Pencil = edit details, FileUser (sky) = candidate CV, Eye (violet) = open the session report.
 */
export const SESSION_ROW_ACTIONS = {
  edit: { Icon: Pencil, label: "Edit session details", tone: "text-muted-foreground" },
  resume: { Icon: FileUser, label: "View CV / resume", tone: "text-sky-600 dark:text-sky-400" },
  session: { Icon: Eye, label: "View session report", tone: "text-violet-600 dark:text-violet-400" },
} as const;
