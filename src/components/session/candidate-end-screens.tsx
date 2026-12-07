"use client";

import { BrandWordmark } from "@/components/ui/brand-wordmark";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CandidateFeedback } from "@/components/session/candidate-feedback";
import { EXPIRED_INVITE_MESSAGE } from "@/lib/session-link";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/lib/messaging/templates";
import { CheckCircle2, Clock, Loader2, ShieldAlert, WifiOff } from "lucide-react";

export const PRODUCT_SITE_URL = "https://resiliencesoftinterview.com";

type EndScreenTone = "success" | "danger" | "warning";

const TONE_STYLES: Record<
  EndScreenTone,
  { bar: string; badge: string; iconBg: string }
> = {
  success: {
    bar: "bg-emerald-500",
    badge:
      "bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-400",
    iconBg:
      "bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/20 dark:text-emerald-400",
  },
  danger: {
    bar: "bg-rose-500",
    badge:
      "bg-rose-500/10 text-rose-700 ring-1 ring-rose-500/20 dark:text-rose-400",
    iconBg:
      "bg-rose-500/10 text-rose-600 ring-1 ring-rose-500/20 dark:text-rose-400",
  },
  warning: {
    bar: "bg-amber-500",
    badge:
      "bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-400",
    iconBg:
      "bg-amber-500/10 text-amber-600 ring-1 ring-amber-500/20 dark:text-amber-400",
  },
};

export function EndScreenShell({
  tone,
  statusLabel,
  icon,
  title,
  description,
  children,
}: {
  tone: EndScreenTone;
  statusLabel: string;
  icon: React.ReactNode;
  title: string;
  description: React.ReactNode;
  children?: React.ReactNode;
}) {
  const styles = TONE_STYLES[tone];

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-gradient-to-b from-muted/50 via-background to-muted/30 px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="mb-6 flex justify-center">
        <BrandWordmark height={36} priority />
      </div>

      <Card className="w-full max-w-lg overflow-hidden rounded-2xl border-border/70 shadow-lg">
        <div className={cn("h-1.5 w-full", styles.bar)} />
        <CardContent className="px-6 py-8 text-center sm:px-8 sm:py-10">
          <div
            className={cn(
              "mx-auto flex h-16 w-16 items-center justify-center rounded-2xl",
              styles.iconBg,
            )}
          >
            {icon}
          </div>

          <div className="mt-5">
            <span
              className={cn(
                "inline-flex items-center rounded-full px-3 py-1 text-xs font-medium",
                styles.badge,
              )}
            >
              {statusLabel}
            </span>
          </div>

          <h1 className="mt-3 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {title}
          </h1>

          <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>

          {children}
        </CardContent>
      </Card>
    </div>
  );
}

/** Shown right after a candidate finishes. */
export function CandidateThankYou({
  timeLimitReached = false,
  sessionId,
  inviteToken,
}: {
  timeLimitReached?: boolean;
  /** When known, an optional feedback form is shown. */
  sessionId?: string | null;
  inviteToken?: string | null;
}) {
  return (
    <EndScreenShell
      tone="success"
      statusLabel="Interview Completed"
      icon={<CheckCircle2 className="h-8 w-8" />}
      title="Thank you for completing your interview!"
      description="Your responses have been submitted successfully. Our hiring team will review your interview and follow up with you."
    >
      {timeLimitReached && (
        <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-left text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          The session time limit was reached, so your interview was automatically
          saved and concluded.
        </div>
      )}

      <div className="mt-6 rounded-xl border border-border/60 bg-muted/40 p-4 text-left">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          What happens next
        </p>
        <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
            <span>Your interview recording and answers are safely stored.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
            <span>The hiring team will contact you once your review is complete.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
            <span>You may safely close this browser tab now.</span>
          </li>
        </ul>
      </div>

      {sessionId ? (
        <CandidateFeedback sessionId={sessionId} inviteToken={inviteToken} />
      ) : null}
    </EndScreenShell>
  );
}

/** Shown when a candidate is disqualified due to integrity / proctoring alerts. */
export function CandidateDisqualifiedScreen() {
  return (
    <EndScreenShell
      tone="danger"
      statusLabel="Session Ended"
      icon={<ShieldAlert className="h-8 w-8" />}
      title="Interview Ended — Disqualified"
      description="This session was automatically ended after repeated integrity alerts (such as switching tabs or apps, leaving the page, or looking away from the camera)."
    >
      <div className="mt-6 rounded-xl border border-border/60 bg-muted/40 p-4 text-left">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Important information
        </p>
        <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
            <span>This interview session has been closed and cannot be resumed.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
            <span>
              If you believe this occurred by mistake (for example, an incoming call or
              system notification), please contact your recruiter or hiring coordinator.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
            <span>You can safely close this browser tab now.</span>
          </li>
        </ul>
      </div>
    </EndScreenShell>
  );
}

/** Shown when a one-time link was already used, ended, interrupted, or revoked. */
export function LinkExpiredScreen({
  reason = "used",
  sessionId,
  inviteToken,
  onRestart,
}: {
  reason?: "used" | "interrupted" | "expired";
  /** Interview ended early: still let the candidate leave feedback. */
  sessionId?: string | null;
  inviteToken?: string | null;
  /** Interrupted attempts can be retaken from the same link. */
  onRestart?: () => void;
}) {
  if (reason === "interrupted" && onRestart) {
    return (
      <EndScreenShell
        tone="warning"
        statusLabel="Connection Interrupted"
        icon={<WifiOff className="h-8 w-8" />}
        title="Your interview was interrupted"
        description="The connection to this interview was lost. You can start a fresh attempt using the button below."
      >
        <Button size="lg" className="mt-6 w-full sm:w-auto sm:px-8" onClick={onRestart}>
          Start the interview again
        </Button>
      </EndScreenShell>
    );
  }

  return (
    <EndScreenShell
      tone="warning"
      statusLabel={reason === "interrupted" ? "Session Interrupted" : "Link Unavailable"}
      icon={
        reason === "interrupted" ? (
          <WifiOff className="h-8 w-8" />
        ) : (
          <Clock className="h-8 w-8" />
        )
      }
      title="This link has expired"
      description={
        reason === "used"
          ? "This interview link can only be used once, and it has already been used."
          : EXPIRED_INVITE_MESSAGE
      }
    >
      {reason === "used" && (
        <div className="mt-5 rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          {EXPIRED_INVITE_MESSAGE}
        </div>
      )}
      {reason === "interrupted" && sessionId ? (
        <CandidateFeedback sessionId={sessionId} inviteToken={inviteToken} />
      ) : null}
    </EndScreenShell>
  );
}

/** Invite link past its deadline (server verdict `expired: true`). Never a server error. */
export function InviteExpiredScreen({ expiresAt }: { expiresAt?: string | null }) {
  return (
    <EndScreenShell
      tone="warning"
      statusLabel="Link Expired"
      icon={<Clock className="h-8 w-8" />}
      title="This link has expired"
      description={EXPIRED_INVITE_MESSAGE}
    >
      {expiresAt ? (
        <p className="mt-4 text-xs text-muted-foreground" data-testid="invite-expired-at">
          This invitation expired on{" "}
          <span className="font-medium text-foreground">{formatDateTime(expiresAt)}</span>.
        </p>
      ) : null}
    </EndScreenShell>
  );
}

/** Shown while the server is briefly unavailable (deploy / 5xx / network); the page retries on its own. */
export function UpdatingRetryScreen({ attempt }: { attempt?: number }) {
  return (
    <EndScreenShell
      tone="warning"
      statusLabel="Please wait"
      icon={<Loader2 className="h-8 w-8 animate-spin" />}
      title="We're updating — retrying…"
      description="The interview service is briefly unavailable. Keep this page open; it will continue automatically. Your progress is saved."
    >
      {attempt && attempt > 1 ? (
        <p className="mt-4 text-xs text-muted-foreground">Retry attempt {attempt}</p>
      ) : null}
    </EndScreenShell>
  );
}
