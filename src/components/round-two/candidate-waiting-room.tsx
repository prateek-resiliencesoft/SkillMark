"use client";

import { formatCountdown } from "@/lib/round-two/candidate-access";
import { IST_TIME_ZONE } from "@/lib/round-two/reschedule";
import { CalendarClock, Clock, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

const BRAND_GRADIENT = "linear-gradient(90deg, #F23064 0%, #D9328E 35%, #8734BF 70%, #6732D9 100%)";

function formatIn(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

/**
 * Shown before the scheduled start. Counts down with the SERVER clock (`clockOffsetMs` =
 * server now − device now), and calls `onDue` at zero so the page re-checks with the server.
 */
export function CandidateWaitingRoom({
  opensAt,
  clockOffsetMs,
  durationMin,
  onDue,
  heading = "You're all set!",
  message = "Your interview is scheduled. Please stay on this page. You'll be able to join the interview once your scheduled time arrives.",
  footnote = "This page updates by itself. Meanwhile, find a quiet place with a stable connection, and keep your camera and microphone ready.",
  children,
}: {
  opensAt: string;
  clockOffsetMs: number;
  durationMin: number;
  onDue: () => void;
  heading?: string;
  message?: string;
  footnote?: string;
  /** Extra actions under the countdown (the panel page's sign-in buttons). */
  children?: React.ReactNode;
}) {
  const target = Date.parse(opensAt);
  const [now, setNow] = useState(() => Date.now() + clockOffsetMs);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now() + clockOffsetMs), 1000);
    return () => window.clearInterval(t);
  }, [clockOffsetMs]);
  const remaining = Math.max(0, target - now);
  const due = remaining <= 0;
  useEffect(() => {
    if (due) onDue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due]);

  const localZone = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
  const showLocal = !!localZone && localZone !== IST_TIME_ZONE && localZone !== "Asia/Calcutta";

  return (
    <div className="w-full max-w-lg overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm" role="status" aria-live="polite">
      <div className="h-1.5 w-full" style={{ background: BRAND_GRADIENT }} />
      <div className="flex flex-col items-center gap-4 p-6 text-center sm:p-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#8734BF]/10 text-[#8734BF] dark:bg-[#8734BF]/20 dark:text-[#C9A2EC]">
          <CalendarClock className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold">{heading}</h2>
          <p className="text-sm text-muted-foreground">{message}</p>
        </div>
        <div className="w-full rounded-xl border bg-background/60 p-4 text-sm">
          <p className="font-medium">{formatIn(opensAt, IST_TIME_ZONE)}</p>
          {showLocal && <p className="mt-1 text-xs text-muted-foreground">Your local time: {formatIn(opensAt, localZone)}</p>}
          <p className="mt-1 flex items-center justify-center gap-1 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5" /> About {durationMin} minutes
          </p>
        </div>
        {due ? (
          <p className="flex items-center gap-2 text-sm font-medium text-[#6732D9] dark:text-[#A58BF0]">
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Opening your interview…
          </p>
        ) : (
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Starts in</p>
            <p
              className="bg-clip-text font-mono text-3xl font-bold tabular-nums text-transparent sm:text-4xl"
              style={{ backgroundImage: BRAND_GRADIENT }}
              data-testid="r2-countdown"
            >
              {formatCountdown(remaining)}
            </p>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{footnote}</p>
        {children}
      </div>
    </div>
  );
}
