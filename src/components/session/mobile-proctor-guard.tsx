"use client";

import {
  DEFAULT_MAX_MOBILE_VIOLATIONS,
  useMobileProctor,
} from "@/hooks/use-mobile-proctor";
import { getProctoringMode, subscribeProctoringMode } from "@/lib/media-stream-store";
import { AlertTriangle, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";

interface MobileProctorGuardProps {
  /** Active whenever the candidate is inside the live interview in MOBILE_BROWSER_PROCTOR mode. */
  enabled?: boolean;
  sessionId?: string;
  interviewId?: string;
  candidateId?: string | null;
  maxViolations?: number;
  sendHeartbeat?: boolean;
  onDisqualified?: () => void;
}

export function MobileProctorGuard({
  enabled = true,
  sessionId,
  interviewId,
  candidateId,
  maxViolations = DEFAULT_MAX_MOBILE_VIOLATIONS,
  sendHeartbeat = true,
  onDisqualified,
}: MobileProctorGuardProps) {
  const [mode, setMode] = useState(() => getProctoringMode());
  useEffect(() => {
    const sync = () => setMode(getProctoringMode());
    sync();
    return subscribeProctoringMode(sync);
  }, []);

  const active = enabled && mode === "MOBILE_BROWSER_PROCTOR" && !!sessionId;
  const { warning, dismissWarning } = useMobileProctor({
    enabled: active,
    sessionId,
    interviewId,
    candidateId,
    maxViolations,
    sendHeartbeat,
    onDisqualified,
  });

  if (!active || !warning) return null;

  return (
    <div
      role="alert"
      className="fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-[70] w-[min(94vw,28rem)] -translate-x-1/2 rounded-xl border border-amber-500/50 bg-amber-50 p-3 text-amber-950 shadow-lg dark:border-amber-600/60 dark:bg-amber-950/95 dark:text-amber-100"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-xs font-semibold">{warning.message}</p>
          <p className="flex items-center gap-1 text-[11px] opacity-80">
            <ShieldCheck className="h-3 w-3 shrink-0" />
            Mobile Browser Mode (Tab/Focus Proctoring Active)
          </p>
        </div>
        <button
          type="button"
          onClick={dismissWarning}
          aria-label="Dismiss warning"
          className="rounded p-1 hover:bg-amber-200/60 dark:hover:bg-amber-900"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
