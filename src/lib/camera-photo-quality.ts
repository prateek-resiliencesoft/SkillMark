/**
 * Rejects blank / covered / mostly-black camera frames so onboarding
 * cannot accept a black square as the registration photo.
 */

export type PhotoQualityResult =
  | { ok: true }
  | { ok: false; reason: "black" | "blank" | "too_dark" };

/**
 * Sample ImageData luma. Black cover → low mean. Uniform blank → low variance.
 */
export function assessCameraFrame(
  data: Uint8ClampedArray,
  opts: { sampleStep?: number; maxMeanLuma?: number; minStdDev?: number; darkMeanLuma?: number } = {},
): PhotoQualityResult {
  const step = Math.max(1, opts.sampleStep ?? 16);
  const maxMean = opts.maxMeanLuma ?? 18;
  const darkMean = opts.darkMeanLuma ?? 40;
  const minStd = opts.minStdDev ?? 8;

  let n = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i + 2 < data.length; i += 4 * step) {
    // Rec. 601 luma
    const y = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    sum += y;
    sumSq += y * y;
    n += 1;
  }
  if (n < 8) return { ok: false, reason: "blank" };

  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  const std = Math.sqrt(variance);

  if (mean <= maxMean) return { ok: false, reason: "black" };
  if (std < minStd) return { ok: false, reason: "blank" };
  if (mean < darkMean && std < minStd * 1.5) return { ok: false, reason: "too_dark" };
  return { ok: true };
}

export function photoQualityMessage(reason: "black" | "blank" | "too_dark"): string {
  if (reason === "black") {
    return "Photo looks black or covered. Uncover the camera, face the lens in good light, then capture again.";
  }
  if (reason === "blank") {
    return "Photo looks empty or unclear. Make sure your face is visible, then capture again.";
  }
  return "Photo is too dark. Improve lighting, keep your face clearly visible, then capture again.";
}
