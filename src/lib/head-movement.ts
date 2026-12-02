/**
 * Pure logic for Head Movement Detection (anti-cheating).
 * Shared by the browser detector (frame classification + hold/cooldown)
 * and the server (violation counting + disqualification).
 */

export const MAX_HEAD_VIOLATIONS = 4; // 1st–3rd = warning, 4th = disqualify
/** Shared strike policy: every anti-cheating violation type counts. The 4th strike disqualifies. */
export const MAX_STRIKES = MAX_HEAD_VIOLATIONS;
/** The strike the AI announces out loud (the last warning before disqualification). */
export const AI_WARNING_STRIKE = MAX_STRIKES - 1;
export const STRIKE_TYPES = new Set([
  "page_departure", "tab_switch", "focus_lost", "head_movement", "multi_screen", "paste", "copy", "cut",
  "offscreen_voice", "device_switch",
  "TAB_OR_APP_SWITCHED", "WINDOW_FOCUS_LOST", "SPLIT_SCREEN_DETECTED", "CAMERA_PAUSED_BY_OS", "CLIPBOARD_ACTION_BLOCKED",
]);
export const STRIKE_LABEL: Record<string, string> = {
  page_departure: "Left the interview page",
  tab_switch: "Switched tabs",
  focus_lost: "Left the interview window",
  head_movement: "Looked away from the screen",
  multi_screen: "Additional display detected",
  paste: "Pasted external content",
  copy: "Copied content",
  cut: "Cut content",
  offscreen_voice: "Another voice detected while your mouth was closed",
  device_switch: "Camera or microphone was switched",
  TAB_OR_APP_SWITCHED: "Switched tab or app",
  WINDOW_FOCUS_LOST: "Lost window focus / notification shade",
  SPLIT_SCREEN_DETECTED: "Split-screen or floating window detected",
  CAMERA_PAUSED_BY_OS: "Camera paused by OS (backgrounded)",
  CLIPBOARD_ACTION_BLOCKED: "Clipboard or context menu blocked",
};

export type HeadFrameState = "ok" | "looking_away" | "no_face" | "multiple_faces";

export interface HeadMovementThresholds {
  yawDeg: number;
  pitchDeg: number;
  holdMs: number;
  noFaceHoldMs: number;
  cooldownMs: number;
  /** Brief "ok" frames shorter than this don't reset a bad streak (tracking flicker). */
  okGapMs: number;
}

export const DEFAULT_HEAD_THRESHOLDS: HeadMovementThresholds = {
  yawDeg: 28,
  pitchDeg: 22,
  holdMs: 1800, // ignore brief glances
  noFaceHoldMs: 2500,
  cooldownMs: 6000,
  okGapMs: 500,
};

/** Yaw/pitch (degrees) from MediaPipe's 4x4 column-major facial transformation matrix. */
export function matrixToYawPitch(m: ArrayLike<number>): { yaw: number; pitch: number } {
  // r[row][col] = m[col * 4 + row]
  const r20 = m[2];
  const r21 = m[6];
  const r22 = m[10];
  const yaw = Math.asin(Math.max(-1, Math.min(1, -r20))) * (180 / Math.PI);
  const pitch = Math.atan2(r21, r22) * (180 / Math.PI);
  return { yaw, pitch };
}

export function classifyFrame(
  faces: { yaw: number; pitch: number }[],
  t: HeadMovementThresholds = DEFAULT_HEAD_THRESHOLDS,
): HeadFrameState {
  if (faces.length === 0) return "no_face";
  if (faces.length > 1) return "multiple_faces";
  const { yaw, pitch } = faces[0];
  if (Math.abs(yaw) > t.yawDeg || Math.abs(pitch) > t.pitchDeg) return "looking_away";
  return "ok";
}

export const HEAD_STATE_LABEL: Record<Exclude<HeadFrameState, "ok">, string> = {
  looking_away: "Looking away from screen",
  no_face: "Face not visible",
  multiple_faces: "Multiple faces detected",
};

/**
 * Turns a stream of per-frame states into discrete violations: a bad state
 * must persist for holdMs, and violations are separated by cooldownMs.
 */
export class HeadMovementMonitor {
  private badState: HeadFrameState = "ok";
  private badSince: number | null = null;
  private lastViolationAt = -Infinity;
  private okSince: number | null = null;

  constructor(private t: HeadMovementThresholds = DEFAULT_HEAD_THRESHOLDS) {}

  /** Forget any in-progress streak and suppress violations until `until`. */
  reset(until = 0) {
    this.badState = "ok";
    this.badSince = null;
    this.okSince = null;
    this.lastViolationAt = until - this.t.cooldownMs;
  }

  update(state: HeadFrameState, now: number): Exclude<HeadFrameState, "ok"> | null {
    if (state === "ok") {
      if (this.okSince === null) this.okSince = now;
      if (now - this.okSince >= (this.t.okGapMs ?? 0)) {
        this.badState = "ok";
        this.badSince = null;
      }
      return null;
    }
    this.okSince = null;
    // no_face ↔ looking_away flicker during a head turn is one continuous streak
    const sameStreak =
      this.badState === state ||
      (this.badState !== "ok" && state !== "multiple_faces" && this.badState !== "multiple_faces");
    if (!sameStreak || this.badSince === null) {
      this.badState = state;
      this.badSince = now;
    }
    const hold = state === "no_face" ? this.t.noFaceHoldMs : this.t.holdMs;
    if (now - this.badSince >= hold && now - this.lastViolationAt >= this.t.cooldownMs) {
      this.lastViolationAt = now;
      this.badSince = now; // must persist another full hold to count again
      return state;
    }
    return null;
  }
}

export interface StrikeDisplayInfo {
  count: number;
  screens?: { label?: string; width: number; height: number; isPrimary?: boolean }[];
  /** Browser can only pixel-capture the shared display, not every monitor. */
  capturedSharedOnly: boolean;
}

export interface StrikeEvidenceFields {
  type: string;
  when: string;
  whatDetected: string;
  strikeNumber: number;
  displaysSummary: string;
  evidenceAttached: string;
}

export interface LoggedViolation {
  type: string;
  timestamp: number;
  detail?: string;
  imageUrl?: string;
  imagePath?: string;
  screenImageUrl?: string;
  screenImagePath?: string;
  displayInfo?: StrikeDisplayInfo;
  evidence?: StrikeEvidenceFields;
  narrative?: string;
}

export function countHeadViolations(log: unknown[]): number {
  return log.filter((v) => (v as { type?: string })?.type === "head_movement").length;
}

export function countStrikes(log: unknown[]): number {
  return log.filter((v) => STRIKE_TYPES.has(String((v as { type?: string })?.type))).length;
}

/**
 * Server-side: append a violation and decide whether the session is
 * disqualified. All violation types share one strike count (4th disqualifies).
 */
export function applyAntiCheatingViolation(prevLog: unknown[], violation: LoggedViolation) {
  let log = [...prevLog, violation];
  const strikes = countStrikes(log);
  const disqualify = STRIKE_TYPES.has(violation.type) && strikes >= MAX_STRIKES;
  if (disqualify) {
    log = [
      ...log,
      {
        type: "disqualified",
        timestamp: violation.timestamp,
        detail: `Disqualified after ${strikes} anti-cheating violations (last: ${STRIKE_LABEL[violation.type] ?? violation.type})`,
      },
    ];
  }
  return { log, strikes, headViolations: countHeadViolations(log), disqualify };
}

/** Exponential smoothing of head pose across frames (reduces jitter). */
export class PoseSmoother {
  private yaw: number | null = null;
  private pitch: number | null = null;
  constructor(private alpha = 0.45) {}
  reset() { this.yaw = this.pitch = null; }
  update(p: { yaw: number; pitch: number }) {
    this.yaw = this.yaw === null ? p.yaw : this.alpha * p.yaw + (1 - this.alpha) * this.yaw;
    this.pitch = this.pitch === null ? p.pitch : this.alpha * p.pitch + (1 - this.alpha) * this.pitch;
    return { yaw: this.yaw, pitch: this.pitch };
  }
}

/**
 * Reviewer-facing reason saved as the automatic "doubtful" remark when a session
 * is disqualified: how many strikes, and what each one was.
 */
export function disqualificationRemark(log: unknown[]): string {
  const reasons = log
    .filter((v) => STRIKE_TYPES.has(String((v as { type?: string })?.type)))
    .map((v, i) => {
      const type = String((v as { type: string }).type);
      return `${i + 1}. ${STRIKE_LABEL[type] ?? type}`;
    });
  return `Disqualified automatically after ${reasons.length} anti-cheating strikes. Reasons: ${reasons.join("; ")}.`.slice(0, 1000);
}

/**
 * What the AI says aloud on the third strike (the last warning). Returns null for
 * every other strike count. `reason` is the human label of the violation.
 */
export function aiStrikeNotice(strikes: number, reason: string): string | null {
  if (strikes !== AI_WARNING_STRIKE) return null;
  return (
    `This is your third strike, because you ${reason.toLowerCase()}. ` +
    `Please do not do this again, or else we will have to disqualify you. ` +
    `The next strike will disqualify you. Now let's continue with the interview.`
  );
}

export function headWarningMessage(count: number): string {
  const warnings = MAX_HEAD_VIOLATIONS - 1;
  return `Warning ${Math.min(count, warnings)} of ${warnings}: please keep your face toward the screen`;
}
