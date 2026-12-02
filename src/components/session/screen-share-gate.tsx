"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PreflightProvider, usePreflightReport } from "@/hooks/use-preflight-tracker";
import { collectDeviceInfo, parseDeviceSummary } from "@/lib/device-info";
import {
  getProctoringMode,
  getStoredScreenStream,
  setProctoringMode,
  setStoredScreenStream,
  subscribeProctoringMode,
  subscribeScreenStream,
} from "@/lib/media-stream-store";
import { requestInterviewScreenShare } from "@/lib/screen-share-request";
import {
  SCREEN_SHARE_STOPPED_BODY,
  SCREEN_SHARE_STOPPED_TITLE,
  SCREEN_SHARE_UNSUPPORTED_BODY,
  SCREEN_SHARE_UNSUPPORTED_TITLE,
  canUseDisplayMedia,
  checkScreenShareSupport,
  screenShareErrorHelp,
} from "@/lib/screen-share";
import { AlertCircle, Check, Copy, Monitor, RefreshCw, ScreenShare } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";

const boundScreenStreams = new WeakSet<MediaStream>();

/**
 * Listen once for a screen-share track ending. Only clears the shared store
 * and fires `onStopped` when `stream` is still the active screen share, so
 * replacing an older stream never emits a stale `"stopped"` event.
 */
export function bindScreenStreamStop(
  stream: MediaStream,
  onStopped: () => void,
): void {
  if (boundScreenStreams.has(stream)) return;
  const track = stream.getVideoTracks()[0];
  if (!track) return;
  boundScreenStreams.add(stream);
  track.addEventListener("ended", () => {
    if (getStoredScreenStream() !== stream) return;
    setStoredScreenStream(null);
    onStopped();
  });
}

function interviewUrl(): string {
  return typeof window !== "undefined" ? window.location.href : "";
}

function useLiveScreenShare() {
  const [active, setActive] = useState(() => !!getStoredScreenStream());
  useEffect(() => {
    const sync = () => setActive(!!getStoredScreenStream());
    sync();
    return subscribeScreenStream(sync);
  }, []);
  return active;
}

/** Prompt used in the device check and when a share is missing or stopped. */
export function ScreenSharePrompt({
  title,
  onShared,
  reportSource = "screen",
  forceUnsupported = false,
}: {
  title?: string;
  onShared?: () => void;
  reportSource?: string;
  forceUnsupported?: boolean;
}) {
  const report = usePreflightReport();
  const [errorKind, setErrorKind] = useState<"denied" | "not_entire" | "unsupported" | "failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const supported =
    typeof navigator !== "undefined" && canUseDisplayMedia(navigator.mediaDevices);
  const url = interviewUrl();

  const copyLink = useCallback(async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      /* ignore */
    }
  }, [url]);

  const requestShare = useCallback(async () => {
    setBusy(true);
    setErrorKind(null);
    const result = await requestInterviewScreenShare();
    setBusy(false);
    if (!result.ok) {
      if (result.kind === "mobile_fallback") {
        setProctoringMode("MOBILE_BROWSER_PROCTOR");
        await report("screen_share", "skipped", {
          reason: "unsupported",
          proctoringMode: "MOBILE_BROWSER_PROCTOR",
        });
        onShared?.();
        return;
      }
      setErrorKind(result.kind);
      if (result.kind === "denied" || result.kind === "failed") {
        report("screen_share", "denied");
        report("error", "error", { code: result.kind, source: reportSource });
      } else if (result.kind === "unsupported") {
        report("error", "error", { code: "unsupported", source: reportSource });
      }
      return;
    }
    const stream = result.stream;
    const prev = getStoredScreenStream();
    setStoredScreenStream(stream);
    if (prev && prev !== stream) prev.getTracks().forEach((t) => t.stop());
    bindScreenStreamStop(stream, () => {
      void report("screen_share", "stopped");
    });
    await report("screen_share", "started");
    onShared?.();
  }, [onShared, report, reportSource]);

  if (!supported || forceUnsupported || errorKind === "unsupported") {
    const detected = parseDeviceSummary(collectDeviceInfo());
    const detectedLabel = [detected?.browserLabel, detected?.osLabel].filter(Boolean).join(" on ");
    return (
      <Card className="overflow-hidden">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
              <Monitor className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-medium">{SCREEN_SHARE_UNSUPPORTED_TITLE}</p>
              <p className="text-xs text-muted-foreground">{SCREEN_SHARE_UNSUPPORTED_BODY}</p>
              {detectedLabel && (
                <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                  Detected: {detectedLabel}
                </p>
              )}
              {url && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs text-muted-foreground">Copy and open this link on a supported browser:</p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2.5 py-2 text-[11px] sm:py-1">{url}</code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-11 w-full shrink-0 sm:h-9 sm:w-auto"
                      onClick={() => void copyLink()}
                    >
                      {copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                      {copied ? "Copied" : "Copy link"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:p-5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted">
          <ScreenShare className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="flex-1 space-y-2">
          <p className="text-sm font-medium">{title ?? "Screen sharing is required"}</p>
          <p className="text-xs text-muted-foreground">
            After clicking &quot;Share Screen&quot;, select{" "}
            <span className="font-medium text-foreground">&quot;Entire Screen&quot;</span> and click
            &quot;Share&quot;. You cannot continue without it.
          </p>
          {errorKind && (
            <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{screenShareErrorHelp(errorKind)}</span>
            </div>
          )}
          <Button
            type="button"
            size="sm"
            className="h-11 w-full sm:h-9 sm:w-auto"
            onClick={() => void requestShare()}
            disabled={busy}
          >
            {busy ? <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Monitor className="mr-1.5 h-3.5 w-3.5" />}
            {errorKind ? "Retry" : "Share Screen"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Keeps the interview behind a live screen share. A refresh or a direct URL
 * cannot skip the check. If the share ends mid-interview, the session stays
 * mounted and a re-share prompt covers it.
 */
function ScreenShareGateBody({
  optional = false,
  children,
}: {
  optional?: boolean;
  children: ReactNode;
}) {
  const active = useLiveScreenShare();
  const [proctoringMode, setMode] = useState(() => getProctoringMode());
  useEffect(() => {
    const sync = () => setMode(getProctoringMode());
    sync();
    return subscribeProctoringMode(sync);
  }, []);
  const mobileProctorActive =
    proctoringMode === "MOBILE_BROWSER_PROCTOR" || !checkScreenShareSupport();
  const blocked = !optional && !mobileProctorActive && !active;

  return (
    <>
      {children}
      {blocked && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg">
            <ScreenSharePrompt title={SCREEN_SHARE_STOPPED_TITLE} />
            <p className="mt-3 text-center text-xs text-muted-foreground">{SCREEN_SHARE_STOPPED_BODY}</p>
          </div>
        </div>
      )}
    </>
  );
}

export function ScreenShareGate({
  optional = false,
  sessionId,
  inviteToken,
  children,
}: {
  optional?: boolean;
  sessionId?: string;
  inviteToken?: string;
  children: ReactNode;
}) {
  const body = (
    <ScreenShareGateBody optional={optional}>{children}</ScreenShareGateBody>
  );
  if (optional || (!sessionId && !inviteToken)) return body;
  return (
    <PreflightProvider token={inviteToken} sessionId={sessionId}>
      {body}
    </PreflightProvider>
  );
}

