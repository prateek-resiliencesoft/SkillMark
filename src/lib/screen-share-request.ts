/**
 * Browser helper to start a screen share that meets the interview rules.
 * (The rules themselves live in screen-share.ts and are unit-tested.)
 */

import { mediaErrorCode } from "@/lib/preflight";
import {
  canUseDisplayMedia,
  displayMediaOptions,
  isAcceptableScreenShare,
  isLikelyMobileDevice,
} from "@/lib/screen-share";

export type ScreenShareRequestResult =
  | { ok: true; stream: MediaStream }
  | { ok: false; kind: "denied" | "not_entire" | "unsupported" | "mobile_fallback" | "failed" };

export function currentDeviceIsMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  return isLikelyMobileDevice(navigator.userAgent, { maxTouchPoints: navigator.maxTouchPoints ?? 0 });
}

export function classifyDisplayMediaError(
  err: unknown,
  opts: { isMobile?: boolean } = {},
): "denied" | "unsupported" | "mobile_fallback" | "failed" {
  const name = (err as { name?: string })?.name;
  if (name === "NotSupportedError" || name === "TypeError") {
    return opts.isMobile ? "mobile_fallback" : "unsupported";
  }
  if (mediaErrorCode(err) === "permission_denied") {
    // On mobile browsers (e.g. Android Chrome/Firefox) where getDisplayMedia exists
    // on the prototype but automatically rejects with NotAllowedError due to OS/browser
    // restriction, gracefully fall back to mobile browser proctoring instead of blocking.
    return opts.isMobile ? "mobile_fallback" : "denied";
  }
  return "failed";
}

export async function requestInterviewScreenShare(): Promise<ScreenShareRequestResult> {
  if (typeof navigator === "undefined" || !canUseDisplayMedia(navigator.mediaDevices)) {
    return { ok: false, kind: "unsupported" };
  }
  const isMobile = currentDeviceIsMobile();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(
      displayMediaOptions() as DisplayMediaStreamOptions,
    );
  } catch (err) {
    const name = (err as { name?: string })?.name;
    // Some mobile/tablet browsers expose getDisplayMedia but reject displaySurface/preferCurrentTab.
    if (name === "OverconstrainedError" || name === "TypeError") {
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      } catch (err2) {
        return { ok: false, kind: classifyDisplayMediaError(err2, { isMobile }) };
      }
    } else {
      return { ok: false, kind: classifyDisplayMediaError(err, { isMobile }) };
    }
  }
  const surface = (stream.getVideoTracks()[0]?.getSettings() as MediaTrackSettings & { displaySurface?: string })
    ?.displaySurface;
  if (!isAcceptableScreenShare(surface, { isMobile })) {
    stream.getTracks().forEach((t) => t.stop());
    return { ok: false, kind: "not_entire" };
  }
  return { ok: true, stream };
}
