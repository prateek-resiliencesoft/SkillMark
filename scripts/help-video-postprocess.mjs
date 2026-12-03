import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { CAPTURE_HEIGHT, CAPTURE_WIDTH } from "./help-video-director.mjs";
import { probeDurationSec } from "./help-video-tts.mjs";

export const OUTPUT_WIDTH = 1920;
export const OUTPUT_HEIGHT = 1080;
export const OUTPUT_FPS = 30;

export function formatVttTime(totalSec) {
  const safe = Math.max(0, Number(totalSec) || 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

export function buildWebVtt(steps) {
  const lines = ["WEBVTT", ""];
  let idx = 1;
  for (const step of steps) {
    const text = String(step.narration || step.title || "").trim();
    if (!text) continue;
    const start = Math.max(0, Number(step.startSec) || 0);
    const end = Math.max(start + 0.5, Number(step.endSec) || start + 2.5);
    lines.push(String(idx++));
    lines.push(`${formatVttTime(start)} --> ${formatVttTime(end)}`);
    lines.push(text);
    lines.push("");
  }
  return lines.join("\n");
}

function fmt(n) {
  return Number(n).toFixed(4);
}

/**
 * Builds nested FFmpeg piecewise smoothstep expressions for `zoompan` (`z`, `x`, `y`)
 * using the `in` (0-based input frame index at `fps`) variable.
 */
export function buildZoompanExpressions(keyframes, fps = OUTPUT_FPS, srcW = CAPTURE_WIDTH, srcH = CAPTURE_HEIGHT) {
  const sorted = [...(keyframes || [])]
    .sort((a, b) => a.tSec - b.tSec)
    .map((k) => ({
      tSec: Math.max(0, Number(k.tSec) || 0),
      zoom: Math.max(1.0, Math.min(1.6, Number(k.zoom) || 1.0)),
      cx: Number.isFinite(k.cx) ? k.cx : srcW / 2,
      cy: Number.isFinite(k.cy) ? k.cy : srcH / 2,
      easeSec: Math.max(0.05, Number(k.easeSec) || 0.5),
    }));

  if (sorted.length <= 1) {
    const k = sorted[0] ?? { zoom: 1.0, cx: srcW / 2, cy: srcH / 2 };
    const halfW = srcW / (2 * k.zoom);
    const halfH = srcH / (2 * k.zoom);
    const x = Math.max(0, Math.min(srcW - 2 * halfW, k.cx - halfW));
    const y = Math.max(0, Math.min(srcH - 2 * halfH, k.cy - halfH));
    return { zExpr: fmt(k.zoom), xExpr: fmt(x), yExpr: fmt(y) };
  }

  const buildChannel = (getter) => {
    let expr = fmt(getter(sorted[sorted.length - 1]));
    for (let i = sorted.length - 2; i >= 0; i--) {
      const prev = sorted[i];
      const next = sorted[i + 1];
      const v0 = getter(prev);
      const v1 = getter(next);
      const fStart = Math.round(next.tSec * fps);
      const fDur = Math.max(1, Math.round(next.easeSec * fps));
      const fEnd = fStart + fDur;
      // Smoothstep: u = (in - fStart) / fDur; s = u*u*(3 - 2*u)
      const u = `((in-${fStart})/${fDur})`;
      const smooth = `(${fmt(v0)}+(${fmt(v1 - v0)})*(${u}*${u}*(3-2*${u})))`;
      expr = `if(lt(in,${fStart}),${fmt(v0)},if(lt(in,${fEnd}),${smooth},${expr}))`;
    }
    return expr;
  };

  const zExpr = buildChannel((k) => k.zoom);
  const cxExpr = buildChannel((k) => k.cx);
  const cyExpr = buildChannel((k) => k.cy);

  // Convert target center (cx, cy) + current zoom (zoom) into top-left crop coordinates clamped to [0, iw - iw/zoom]
  const xExpr = `max(0,min(iw-iw/zoom,(${cxExpr})-iw/(2*zoom)))`;
  const yExpr = `max(0,min(ih-ih/zoom,(${cyExpr})-ih/(2*zoom)))`;

  return { zExpr, xExpr, yExpr };
}

/**
 * Post-processes raw Playwright WebM capture + camera keyframes + step TTS audio clips
 * into a 1920x1080 30fps H.264/AAC MP4, WebVTT captions, WebP poster, and meta.json.
 */
export function postProcessRecording({
  rawWebmPath,
  outputDir,
  timeline,
  slug,
}) {
  const videoOut = path.join(outputDir, "video.mp4");
  const posterOut = path.join(outputDir, "poster.webp");
  const captionsOut = path.join(outputDir, "captions.vtt");
  const metaOut = path.join(outputDir, "meta.json");

  const { zExpr, xExpr, yExpr } = buildZoompanExpressions(
    timeline.keyframes,
    OUTPUT_FPS,
    CAPTURE_WIDTH,
    CAPTURE_HEIGHT,
  );

  const audioSteps = timeline.steps.filter((s) => s.audioPath);
  const inputs = [];

  // Input 0: raw Playwright video trimmed to action start
  if (timeline.trimStartSec > 0.05) {
    inputs.push("-ss", timeline.trimStartSec.toFixed(3));
  }
  inputs.push("-i", rawWebmPath);

  if (audioSteps.length > 0) {
    for (const step of audioSteps) {
      inputs.push("-i", step.audioPath);
    }
  } else {
    // Silent stereo AAC bed so every video carries a valid audio stream
    inputs.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
  }

  const videoFilter = [
    `[0:v]fps=${OUTPUT_FPS}`,
    `scale=${CAPTURE_WIDTH}:${CAPTURE_HEIGHT}:flags=lanczos`,
    `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${OUTPUT_WIDTH}x${OUTPUT_HEIGHT}:fps=${OUTPUT_FPS}`,
    `format=yuv420p[vout]`,
  ].join(",");

  let audioFilter;
  if (audioSteps.length > 0) {
    const delayedLabels = [];
    const perStepFilters = audioSteps.map((step, idx) => {
      const delayMs = Math.max(0, Math.round(step.startSec * 1000));
      const label = `a${idx}`;
      delayedLabels.push(`[${label}]`);
      return `[${idx + 1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs}[${label}]`;
    });
    audioFilter = `${perStepFilters.join(";")};${delayedLabels.join("")}amix=inputs=${audioSteps.length}:duration=longest:normalize=0,apad[aout]`;
  } else {
    audioFilter = `[1:a]aresample=48000[aout]`;
  }

  const filterComplex = `${videoFilter};${audioFilter}`;

  execFileSync(
    "ffmpeg",
    [
      "-y",
      ...inputs,
      "-filter_complex",
      filterComplex,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "20",
      "-r",
      String(OUTPUT_FPS),
      "-fps_mode",
      "cfr",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ar",
      "48000",
      "-shortest",
      videoOut,
    ],
    { stdio: "inherit" },
  );

  // Extract crisp 1280x720 poster frame at ~0.4s (clean full-frame view before zoom-in)
  const durationSec = Math.round(probeDurationSec(videoOut) * 10) / 10;
  const posterTs = Math.min(0.4, Math.max(0.1, durationSec - 0.5));
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-ss",
      posterTs.toFixed(2),
      "-i",
      videoOut,
      "-frames:v",
      "1",
      "-vf",
      "scale=1280:720:flags=lanczos",
      "-c:v",
      "libwebp",
      "-quality",
      "86",
      posterOut,
    ],
    { stdio: "inherit" },
  );

  const vtt = buildWebVtt(timeline.steps);
  writeFileSync(captionsOut, vtt, "utf8");

  const meta = {
    slug,
    durationSec: Math.round(durationSec),
    width: OUTPUT_WIDTH,
    height: OUTPUT_HEIGHT,
    fps: OUTPUT_FPS,
    hasCaptions: true,
    hasPoster: true,
    recordedAt: new Date().toISOString(),
    chapters: timeline.steps.map((s) => ({
      id: s.id,
      startSec: Math.round(s.startSec),
      endSec: Math.round(s.endSec),
    })),
  };
  writeFileSync(metaOut, JSON.stringify(meta, null, 2) + "\n", "utf8");

  return { videoOut, posterOut, captionsOut, metaOut, meta };
}
