/**
 * Pure mobile browser proctoring rules & violation helpers.
 * Shared by both client (`useMobileProctor`) and server (`/api/session/proctor-violation`).
 */

export const DEFAULT_MAX_MOBILE_VIOLATIONS = 3;
export const SPLIT_SCREEN_RATIO_THRESHOLD = 0.75;

export const MOBILE_PROCTOR_VIOLATION_TYPES = [
  "TAB_OR_APP_SWITCHED",
  "WINDOW_FOCUS_LOST",
  "SPLIT_SCREEN_DETECTED",
  "CAMERA_PAUSED_BY_OS",
  "CLIPBOARD_ACTION_BLOCKED",
] as const;

export type MobileProctorViolationType = (typeof MOBILE_PROCTOR_VIOLATION_TYPES)[number];

/** Focus/tab-switch violations that count toward automatic interview termination. */
export const FOCUS_TERMINATION_TYPES = new Set<MobileProctorViolationType>([
  "TAB_OR_APP_SWITCHED",
  "WINDOW_FOCUS_LOST",
  "SPLIT_SCREEN_DETECTED",
  "CAMERA_PAUSED_BY_OS",
]);

/**
 * Detect split-screen or floating window mode when viewport shrinks below 75%
 * of initial dimensions. Ignores clean 90° portrait↔landscape orientation swaps.
 */
export function isSplitScreenResize(
  initial: { width: number; height: number },
  current: { width: number; height: number },
  threshold = SPLIT_SCREEN_RATIO_THRESHOLD,
): boolean {
  if (initial.width <= 0 || initial.height <= 0 || current.width <= 0 || current.height <= 0) {
    return false;
  }
  const rotatedWidthOk = current.width >= initial.height * threshold;
  const rotatedHeightOk = current.height >= initial.width * threshold;
  const isOrientationSwap =
    (initial.width < initial.height && current.width > current.height) ||
    (initial.width > initial.height && current.width < current.height);
  if (isOrientationSwap && rotatedWidthOk && rotatedHeightOk) {
    return false;
  }
  return current.width < initial.width * threshold || current.height < initial.height * threshold;
}

export function shouldTerminateForMobileViolations(
  focusViolationCount: number,
  maxViolations = DEFAULT_MAX_MOBILE_VIOLATIONS,
): boolean {
  return focusViolationCount >= maxViolations;
}

export function mobileViolationMessage(
  type: MobileProctorViolationType,
  count: number,
  maxViolations: number,
): string {
  switch (type) {
    case "TAB_OR_APP_SWITCHED":
      return `Warning ${count}/${maxViolations}: Switching tabs or leaving the interview screen is prohibited.`;
    case "WINDOW_FOCUS_LOST":
      return `Warning ${count}/${maxViolations}: Notification overlays or leaving window focus is prohibited.`;
    case "SPLIT_SCREEN_DETECTED":
      return `Warning ${count}/${maxViolations}: Split-screen or floating windows are prohibited during the interview.`;
    case "CAMERA_PAUSED_BY_OS":
      return `Warning ${count}/${maxViolations}: Camera was paused by your device. Keep the interview in the foreground.`;
    case "CLIPBOARD_ACTION_BLOCKED":
      return "Copy, paste, and context menu actions are disabled during this interview.";
  }
}
