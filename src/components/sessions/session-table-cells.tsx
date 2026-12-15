"use client";

/**
 * Status / Round / Decision cells shared by the All Sessions table (/sessions) and the
 * per-interview Sessions table, so both render the same badges.
 */

import { ExpiredBadge } from "@/components/candidates/extend-expiry-dialog";
import { QuitEarlyBadge } from "@/components/candidates/quit-early-badge";
import { Badge } from "@/components/ui/badge";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { STATUS_TONE_CLASS, type StatusDisplay } from "@/lib/session-status-display";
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

/** One round badge. Prefix (R1/R2) only when both rounds are shown. */
function RoundStatusBadge({
  short,
  status,
  prefixed,
}: {
  short: string;
  status: StatusDisplay;
  prefixed: boolean;
}) {
  const text = prefixed ? `${short} ${status.label}` : status.label;
  return (
    <Badge
      variant="outline"
      aria-label={`${text}: ${status.hint}`}
      title={status.hint}
      className={cn("whitespace-nowrap font-medium", STATUS_TONE_CLASS[status.tone])}
    >
      {status.tone === "live" && <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {text}
    </Badge>
  );
}

/**
 * Status column. Prefer `r1` / `r2` (from statusColumnDisplays): peer badges for each
 * round's actual state. Legacy `r1Label` path kept for batch tables without Round 2.
 */
export function SessionStatusCell({
  r1,
  r2 = null,
  r1Label,
  session,
  linkExpired = false,
  r1Short = "R1",
  r2Short = "R2",
  quitEarlyLabel,
  hint,
  children,
}: {
  r1?: StatusDisplay;
  r2?: StatusDisplay | null;
  r1Label?: string;
  session?: { status?: string | null; endReason?: string | null } | null;
  linkExpired?: boolean;
  r1Short?: string;
  r2Short?: string;
  quitEarlyLabel?: string;
  hint?: string | null;
  children?: ReactNode;
}) {
  if (r1) {
    const dual = !!r2;
    return (
      <div className="flex flex-col items-start gap-0.5">
        <WithHint hint={hint ?? (dual ? undefined : r1.hint)}>
          <RoundStatusBadge short={r1Short} status={r1} prefixed={dual} />
          {r2 ? <RoundStatusBadge short={r2Short} status={r2} prefixed /> : null}
        </WithHint>
        {children}
      </div>
    );
  }
  const label = r1Label ?? "Not started";
  return (
    <div className="flex flex-col items-start gap-0.5">
      <WithHint hint={hint}>
        <Badge variant={getSessionBadgeVariant(label)} className="whitespace-nowrap">
          {label}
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
