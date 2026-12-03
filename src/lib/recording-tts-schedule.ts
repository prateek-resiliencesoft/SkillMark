export const RECORDING_TTS_SAMPLE_RATE = 24_000;
/** Pre-roll applied when the recording TTS queue restarts after a gap or on cold start. */
export const RECORDING_TTS_PREROLL_S = 0.18;
/** Short fade-in (4 ms @ 24 kHz) on the first chunk after a gap to prevent clicks. */
export const RECORDING_TTS_FADE_IN_SAMPLES = 96;

export interface TtsScheduleInput {
  now: number;
  lastEnd: number;
  preRollS?: number;
}

export interface TtsScheduleResult {
  startAt: number;
  afterGap: boolean;
}

/**
 * Compute the next contiguous playback start time for a TTS chunk in the
 * recording mixer. When the queue ran dry (`lastEnd <= now`), restarts at
 * `now + preRollS` and flags `afterGap: true` so the caller can apply a
 * short fade-in.
 */
export function nextTtsStart({
  now,
  lastEnd,
  preRollS = RECORDING_TTS_PREROLL_S,
}: TtsScheduleInput): TtsScheduleResult {
  if (lastEnd > now) {
    return { startAt: lastEnd, afterGap: false };
  }
  return { startAt: now + preRollS, afterGap: true };
}

/** Return a copy of `samples` with a linear fade-in over the leading `fadeSamples`. */
export function applyTtsFadeIn(
  samples: Float32Array,
  fadeSamples = RECORDING_TTS_FADE_IN_SAMPLES,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(samples.length);
  out.set(samples);
  const n = Math.min(Math.max(0, fadeSamples), out.length);
  for (let i = 0; i < n; i++) {
    out[i] *= i / n;
  }
  return out;
}
