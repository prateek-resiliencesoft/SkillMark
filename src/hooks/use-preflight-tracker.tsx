"use client";

import {
  collectDeviceInfo,
  type PreflightEventStatus,
  type PreflightEventType,
} from "@/lib/preflight";
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";

type ReportFn = (
  type: PreflightEventType,
  status: PreflightEventStatus,
  detail?: Record<string, unknown>,
) => Promise<boolean>;

const PreflightContext = createContext<ReportFn>(async () => true);

export function usePreflightReport(): ReportFn {
  return useContext(PreflightContext);
}

const SLEEP = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function PreflightProvider({
  token,
  sessionId,
  children,
}: {
  token?: string;
  sessionId?: string;
  children: ReactNode;
}) {
  const report = useCallback<ReportFn>(
    async (type, status, detail) => {
      if (!token && !sessionId) return true;
      const body = JSON.stringify({
        token,
        sessionId,
        type,
        status,
        detail,
        device: collectDeviceInfo(),
      });
      // Step completions (especially screen_share/started, photo_captured, mic_check)
      // gate /api/session/start, so retry transient network/429/5xx failures briefly.
      const maxAttempts = type === "heartbeat" || type === "error" ? 1 : 3;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const res = await fetch("/api/session/preflight", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            keepalive: true,
          });
          if (res.ok) return true;
          if (res.status !== 429 && res.status < 500) return false;
          if (attempt + 1 < maxAttempts) {
            const retryAfter = Number(res.headers.get("Retry-After"));
            const waitMs = res.status === 429 && retryAfter > 0
              ? Math.min(retryAfter * 1_000, 3_000)
              : 400 * (attempt + 1);
            await SLEEP(waitMs);
          }
        } catch {
          if (attempt + 1 < maxAttempts) await SLEEP(400 * (attempt + 1));
        }
      }
      return false;
    },
    [token, sessionId],
  );

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    if (!token && !sessionId) return;
    opened.current = true;
    report("link_opened", "done");
  }, [report, token, sessionId]);

  useEffect(() => {
    if (!token && !sessionId) return;
    const id = window.setInterval(() => report("heartbeat", "done"), 120_000);
    return () => window.clearInterval(id);
  }, [report, token, sessionId]);

  return <PreflightContext.Provider value={report}>{children}</PreflightContext.Provider>;
}
