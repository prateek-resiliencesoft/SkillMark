import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import OpenAI from "openai";

const CACHE_DIR = path.resolve(process.cwd(), ".cache/help-tts");
const DEFAULT_EDGE_VOICE = process.env.HELP_TTS_EDGE_VOICE || "en-US-AndrewMultilingualNeural";

export function probeDurationSec(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ],
    { encoding: "utf8" },
  ).trim();
  const n = Number(out);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function estimateNarrationSec(text) {
  const words = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(2.6, Math.round((words / 2.55 + 1.0) * 10) / 10);
}

function hashKey(provider, voice, text) {
  return createHash("sha256").update(`${provider}:${voice}:${text}`).digest("hex").slice(0, 20);
}

function hasCommand(cmd) {
  try {
    execFileSync("which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function isOfficialOpenAiBase(baseUrl) {
  if (!baseUrl) return true;
  return /^https:\/\/api\.openai\.com(\/|$)/i.test(baseUrl.trim());
}

function synthesizeEdgeTts(text, outFile, voice) {
  const args = ["--voice", voice, "--rate=+4%", "--text", text, "--write-media", outFile];
  if (hasCommand("edge-tts")) {
    execFileSync("edge-tts", args, { stdio: "pipe" });
    return true;
  }
  if (hasCommand("uvx")) {
    execFileSync("uvx", ["edge-tts", ...args], { stdio: "pipe" });
    return true;
  }
  return false;
}

function synthesizeEspeak(text, outFile) {
  if (!hasCommand("espeak-ng")) return false;
  const wavFile = outFile.replace(/\.mp3$/, ".wav");
  execFileSync("espeak-ng", ["-s", "165", "-w", wavFile, text], { stdio: "pipe" });
  execFileSync("ffmpeg", ["-y", "-i", wavFile, "-c:a", "libmp3lame", "-b:a", "128k", outFile], {
    stdio: "pipe",
  });
  return true;
}

/**
 * Generates (or loads cached) TTS audio clips for each scenario step.
 * Provider waterfall:
 *   1. OpenAI `tts-1` (when official OpenAI key is configured)
 *   2. Microsoft Neural `edge-tts` (via `edge-tts` or `uvx edge-tts`)
 *   3. Local `espeak-ng` fallback
 *   4. Word-rate silent pacing when `--no-tts` is set or no TTS backend succeeds
 */
export async function prepareStepNarration(
  steps,
  { enabled = true, voice = "nova", model = "tts-1" } = {},
) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const openaiKey = process.env.HELP_TTS_OPENAI_KEY?.trim() || (
    isOfficialOpenAiBase(process.env.OPENAI_BASE_URL) ? process.env.OPENAI_API_KEY?.trim() : ""
  );
  let openaiClient = enabled && openaiKey
    ? new OpenAI({ apiKey: openaiKey, baseURL: "https://api.openai.com/v1" })
    : null;
  let edgeAvailable = enabled && (hasCommand("edge-tts") || hasCommand("uvx"));

  let activeProvider = "none";
  const results = [];

  for (const step of steps) {
    const narration = String(step.narration || "").trim();
    if (!narration) {
      results.push({ id: step.id, narration: "", audioPath: null, durationSec: step.minDurationSec ?? 2.5 });
      continue;
    }

    if (!enabled) {
      results.push({
        id: step.id,
        narration,
        audioPath: null,
        durationSec: Math.max(step.minDurationSec ?? 2.5, estimateNarrationSec(narration)),
      });
      continue;
    }

    let audioPath = null;

    if (openaiClient) {
      const cacheFile = path.join(CACHE_DIR, `openai-${hashKey(model, voice, narration)}.mp3`);
      try {
        if (!existsSync(cacheFile)) {
          const response = await openaiClient.audio.speech.create({
            model,
            voice,
            input: narration,
            response_format: "mp3",
          });
          writeFileSync(cacheFile, Buffer.from(await response.arrayBuffer()));
        }
        audioPath = cacheFile;
        activeProvider = `openai:${voice}`;
      } catch (err) {
        console.warn(`    OpenAI TTS unavailable (${err?.status || err?.message || err}), falling back to Edge Neural TTS.`);
        openaiClient = null;
      }
    }

    if (!audioPath && edgeAvailable) {
      const cacheFile = path.join(CACHE_DIR, `edge-${hashKey("edge", DEFAULT_EDGE_VOICE, narration)}.mp3`);
      try {
        if (!existsSync(cacheFile)) {
          synthesizeEdgeTts(narration, cacheFile, DEFAULT_EDGE_VOICE);
        }
        if (existsSync(cacheFile)) {
          audioPath = cacheFile;
          activeProvider = `edge:${DEFAULT_EDGE_VOICE}`;
        }
      } catch (err) {
        console.warn(`    Edge TTS failed (${err?.message || err}), falling back.`);
        edgeAvailable = false;
      }
    }

    if (!audioPath && hasCommand("espeak-ng")) {
      const cacheFile = path.join(CACHE_DIR, `espeak-${hashKey("espeak", "default", narration)}.mp3`);
      try {
        if (!existsSync(cacheFile)) synthesizeEspeak(narration, cacheFile);
        if (existsSync(cacheFile)) {
          audioPath = cacheFile;
          activeProvider = "espeak-ng";
        }
      } catch {
        // Ignore and fall back to timed silence.
      }
    }

    const durationSec = audioPath
      ? Math.max(step.minDurationSec ?? 2.0, probeDurationSec(audioPath))
      : Math.max(step.minDurationSec ?? 2.5, estimateNarrationSec(narration));

    results.push({
      id: step.id,
      narration,
      audioPath,
      durationSec,
    });
  }

  return {
    usedTts: activeProvider !== "none",
    provider: activeProvider,
    steps: results,
  };
}
