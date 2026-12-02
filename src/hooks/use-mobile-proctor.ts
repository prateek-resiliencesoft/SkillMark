"use client";

import { detectionsSuppressed, markInterviewEnded } from "@/lib/anti-cheating-state";
import { publishAiNotice, publishStrike } from "@/lib/integrity/bus";
import { getStoredCameraStream } from "@/lib/media-stream-store";
import {
  DEFAULT_MAX_MOBILE_VIOLATIONS,
  FOCUS_TERMINATION_TYPES,
  isSplitScreenResize,
  mobileViolationMessage,
  shouldTerminateForMobileViolations,
  SPLIT_SCREEN_RATIO_THRESHOLD,
  type MobileProctorViolationType,
} from "@/lib/mobile-proctor";
import { HEARTBEAT_INTERVAL_MS } from "@/lib/session-link";
import { useCallback, useEffect, useRef, useState } from "react";

export {
  DEFAULT_MAX_MOBILE_VIOLATIONS,
  FOCUS_TERMINATION_TYPES,
  isSplitScreenResize,
  mobileViolationMessage,
  shouldTerminateForMobileViolations,
  SPLIT_SCREEN_RATIO_THRESHOLD,
  type MobileProctorViolationType,
} from "@/lib/mobile-proctor";

export interface MobileProctorWarning {
  type: MobileProctorViolationType;
  count: number;
  maxViolations: number;
  message: string;
  timestamp: number;
}

function dispatchViolationBeacon(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon("/api/session/proctor-violation", blob)) return;
    }
  } catch {
    /* fall through to keepalive fetch */
  }
  void fetch("/api/session/proctor-violation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}

export interface UseMobileProctorOptions {
  enabled: boolean;
  sessionId?: string;
  interviewId?: string;
  candidateId?: string | null;
  maxViolations?: number;
  /** Skip sending own 5s heartbeat if useInterviewLinkGuard already sends one. */
  sendHeartbeat?: boolean;
  onDisqualified?: () => void;
}

export function useMobileProctor({
  enabled,
  sessionId,
  interviewId,
  candidateId,
  maxViolations = DEFAULT_MAX_MOBILE_VIOLATIONS,
  sendHeartbeat = true,
  onDisqualified,
}: UseMobileProctorOptions) {
  const [warning, setWarning] = useState<MobileProctorWarning | null>(null);
  const [violationCount, setViolationCount] = useState(0);
  const focusCountRef = useRef(0);
  const terminatedRef = useRef(false);
  const lastEventAtRef = useRef<Record<string, number>>({});
  const onDisqualifiedRef = useRef(onDisqualified);
  onDisqualifiedRef.current = onDisqualified;

  const dismissWarning = useCallback(() => setWarning(null), []);

  const recordViolation = useCallback(
    (type: MobileProctorViolationType, detail?: string) => {
      if (!enabled || !sessionId || terminatedRef.current || detectionsSuppressed()) return;
      const now = Date.now();
      const cooldownMs = type === "CLIPBOARD_ACTION_BLOCKED" ? 1500 : 2500;
      if (now - (lastEventAtRef.current[type] ?? 0) < cooldownMs) return;
      // Avoid double-firing blur + visibilitychange for the same switch
      if (
        type === "WINDOW_FOCUS_LOST" &&
        now - (lastEventAtRef.current["TAB_OR_APP_SWITCHED"] ?? 0) < 2500
      ) {
        return;
      }
      lastEventAtRef.current[type] = now;

      const countsTowardLimit = FOCUS_TERMINATION_TYPES.has(type);
      if (countsTowardLimit) {
        focusCountRef.current += 1;
        setViolationCount(focusCountRef.current);
      }
      const count = focusCountRef.current;
      const terminated = countsTowardLimit && shouldTerminateForMobileViolations(count, maxViolations);
      const message = mobileViolationMessage(type, Math.min(count, maxViolations), maxViolations);

      dispatchViolationBeacon({
        sessionId,
        interviewId,
        candidateId: candidateId ?? undefined,
        type,
        timestamp: now,
        count,
        maxViolations,
        detail: detail ?? message,
        proctoringMode: "MOBILE_BROWSER_PROCTOR",
      });

      publishStrike({
        count,
        max: maxViolations,
        disqualified: terminated,
        lastReason: detail ?? type,
      });

      if (terminated) {
        terminatedRef.current = true;
        markInterviewEnded();
        setWarning({ type, count, maxViolations, message, timestamp: now });
        onDisqualifiedRef.current?.();
      } else {
        setWarning({ type, count, maxViolations, message, timestamp: now });
        if (countsTowardLimit && count === maxViolations - 1) {
          publishAiNotice(
            `Please stay on the interview screen. One more tab switch or app switch will end the interview.`,
          );
        }
      }
    },
    [enabled, sessionId, interviewId, candidateId, maxViolations],
  );

  // 1 & 2. Tab/App switch (visibilitychange + pagehide) and Window Focus Loss (blur)
  useEffect(() => {
    if (!enabled || !sessionId) return;

    const onVisibilityChange = () => {
      if (document.hidden) {
        recordViolation("TAB_OR_APP_SWITCHED", "Document hidden / switched tab or app");
      }
    };
    const onPageHide = () => {
      recordViolation("TAB_OR_APP_SWITCHED", "Page hidden / app switched");
    };
    const onBlur = () => {
      if (!document.hidden) {
        recordViolation("WINDOW_FOCUS_LOST", "Window lost focus (notification shade or overlay)");
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("blur", onBlur);
    };
  }, [enabled, sessionId, recordViolation]);

  // 3. Split-screen / floating window detection (< 75% of initial innerWidth or innerHeight)
  useEffect(() => {
    if (!enabled || !sessionId || typeof window === "undefined") return;
    const initial = { width: window.innerWidth, height: window.innerHeight };

    const onResize = () => {
      // Ignore soft keyboard opening while typing in an input/textarea
      const active = document.activeElement;
      const typingInInput =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable);
      const current = { width: window.innerWidth, height: window.innerHeight };
      if (typingInInput && current.width >= initial.width * SPLIT_SCREEN_RATIO_THRESHOLD) {
        return;
      }
      if (isSplitScreenResize(initial, current)) {
        recordViolation(
          "SPLIT_SCREEN_DETECTED",
          `Viewport shrank to ${current.width}×${current.height} (initial ${initial.width}×${initial.height})`,
        );
      }
    };

    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [enabled, sessionId, recordViolation]);

  // 4. Hardware camera pause detection (mute / ended on active MediaStream video track)
  useEffect(() => {
    if (!enabled || !sessionId) return;
    const stream = getStoredCameraStream();
    const track = stream?.getVideoTracks()[0];
    if (!track) return;

    const onMute = () => {
      recordViolation("CAMERA_PAUSED_BY_OS", "Camera video track muted by OS");
    };
    const onEnded = () => {
      recordViolation("CAMERA_PAUSED_BY_OS", "Camera video track ended unexpectedly");
    };

    track.addEventListener("mute", onMute);
    track.addEventListener("ended", onEnded);
    return () => {
      track.removeEventListener("mute", onMute);
      track.removeEventListener("ended", onEnded);
    };
  }, [enabled, sessionId, recordViolation]);

  // 5. Clipboard & context menu lock
  useEffect(() => {
    if (!enabled || !sessionId) return;

    const blockClipboard = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      recordViolation("CLIPBOARD_ACTION_BLOCKED", `Blocked ${e.type} action`);
    };

    document.addEventListener("copy", blockClipboard, true);
    document.addEventListener("cut", blockClipboard, true);
    document.addEventListener("paste", blockClipboard, true);
    document.addEventListener("contextmenu", blockClipboard, true);
    return () => {
      document.removeEventListener("copy", blockClipboard, true);
      document.removeEventListener("cut", blockClipboard, true);
      document.removeEventListener("paste", blockClipboard, true);
      document.removeEventListener("contextmenu", blockClipboard, true);
    };
  }, [enabled, sessionId, recordViolation]);

  // 6. Lightweight 5-second heartbeat ping with visibilityState and proctoringMode
  useEffect(() => {
    if (!enabled || !sessionId || !sendHeartbeat) return;
    const beat = () => {
      void fetch("/api/session/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          visibilityState: typeof document !== "undefined" ? document.visibilityState : "visible",
          proctoringMode: "MOBILE_BROWSER_PROCTOR",
        }),
        keepalive: true,
      }).catch(() => {});
    };
    beat();
    const id = window.setInterval(beat, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [enabled, sessionId, sendHeartbeat]);

  return { warning, violationCount, dismissWarning };
}
