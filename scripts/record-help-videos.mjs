#!/usr/bin/env node
/**
 * Records 1080p 30fps walkthrough videos with animated cursor, click ripples,
 * FFmpeg smooth zoom keyframes, TTS voiceover narration, WebVTT captions, and WebP posters,
 * then uploads artifacts to STORAGE_DIR (local) or /api/admin/help-videos/upload (remote).
 *
 * Usage:
 *   APP_URL=http://127.0.0.1:3000 SHOT_EMAIL=... SHOT_PASS=... npm run help:record -- [slug ...]
 *   Flags: --no-tts | --headed | --upload local|remote
 */
import "dotenv/config";
import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAPTURE_HEIGHT,
  CAPTURE_WIDTH,
  injectStudioCursor,
  StudioDirector,
} from "./help-video-director.mjs";
import { prepareStepNarration } from "./help-video-tts.mjs";
import { postProcessRecording } from "./help-video-postprocess.mjs";
import { STARTER_SCENARIOS } from "./help-scenarios/starter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const GENERATED_META_PATH = path.join(ROOT, "src/content/help-videos.generated.json");
const STORAGE_DIR = path.resolve(ROOT, process.env.STORAGE_DIR || "./storage");

const BASE = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
const EMAIL = process.env.SHOT_EMAIL || "user@user.com";
const PASS = process.env.SHOT_PASS || "Skillmark123!";
const TTS_VOICE = process.env.HELP_TTS_VOICE || "nova";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const uploadFlagIdx = args.indexOf("--upload");
const uploadMode = uploadFlagIdx >= 0 ? args[uploadFlagIdx + 1] || "local" : "local";
const requestedSlugs = new Set(
  args.filter((a, i) => !a.startsWith("--") && (uploadFlagIdx < 0 || i !== uploadFlagIdx + 1)),
);

const useTts = !flags.has("--no-tts");
const headed = flags.has("--headed");

function readGeneratedMeta() {
  if (!existsSync(GENERATED_META_PATH)) return {};
  try {
    return JSON.parse(readFileSync(GENERATED_META_PATH, "utf8"));
  } catch {
    return {};
  }
}

function writeLocalStorage(slug, files) {
  const destDir = path.join(STORAGE_DIR, "help-videos", slug);
  mkdirSync(destDir, { recursive: true });
  const mapping = [
    ["video.mp4", files.videoOut, "video/mp4"],
    ["poster.webp", files.posterOut, "image/webp"],
    ["captions.vtt", files.captionsOut, "text/vtt; charset=utf-8"],
    ["meta.json", files.metaOut, "application/json; charset=utf-8"],
  ];
  for (const [name, src, mime] of mapping) {
    const target = path.join(destDir, name);
    writeFileSync(target, readFileSync(src));
    writeFileSync(`${target}.meta`, mime, "utf8");
  }
  return destDir;
}

async function uploadRemote(slug, files) {
  const secret = process.env.HELP_VIDEOS_UPLOAD_SECRET?.trim();
  if (!secret) {
    throw new Error("HELP_VIDEOS_UPLOAD_SECRET is required for --upload remote");
  }
  const form = new FormData();
  form.append("slug", slug);
  form.append("video", new Blob([readFileSync(files.videoOut)], { type: "video/mp4" }), "video.mp4");
  form.append("poster", new Blob([readFileSync(files.posterOut)], { type: "image/webp" }), "poster.webp");
  form.append("captions", new Blob([readFileSync(files.captionsOut)], { type: "text/vtt" }), "captions.vtt");
  form.append("meta", new Blob([readFileSync(files.metaOut)], { type: "application/json" }), "meta.json");

  const res = await fetch(`${BASE}/api/admin/help-videos/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Remote upload failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

async function waitForAppReady(page) {
  // Wait for dashboard shell (sidebar + header) and initial data queries to settle
  await page.waitForSelector("header, aside", { timeout: 60000 }).catch(() => {});
  await page.waitForSelector("main", { timeout: 60000 }).catch(() => {});
  await page
    .waitForFunction(
      () => {
        const main = document.querySelector("main");
        if (!main) return false;
        const text = (main.textContent || "").trim();
        const fullSpinner = document.querySelector(".animate-spin");
        return text.length > 20 && !fullSpinner;
      },
      { timeout: 30000 },
    )
    .catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  const remind = page.getByText("Remind me next time");
  if (await remind.isVisible().catch(() => false)) {
    await remind.click().catch(() => {});
  }
  await page.waitForTimeout(700);
}

async function authenticateContext(context) {
  const loginRes = await context.request.post(`${BASE}/api/auth/login`, {
    data: { email: EMAIL, password: PASS },
  });
  if (!loginRes.ok()) {
    throw new Error(`Login failed (${loginRes.status()}): ${await loginRes.text()}`);
  }

  // Pick active organization cookie so dashboard routes render directly
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem(
      "aural_onboarding_tour",
      JSON.stringify({ currentStep: 0, completed: true, dismissed: true }),
    );
  });
  await page.goto(`${BASE}/organizations?pick=1&next=%2Fdashboard`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  const orgBtn = page.locator('[role="button"]').filter({ hasText: /members/i }).first();
  await orgBtn.waitFor({ state: "visible", timeout: 60000 });
  await orgBtn.click();
  await page.waitForURL("**/dashboard", { timeout: 60000 });
  await waitForAppReady(page);
  const storageState = await context.storageState();
  await page.close();
  return storageState;
}

async function main() {
  const scenarios = STARTER_SCENARIOS.filter(
    (s) => requestedSlugs.size === 0 || requestedSlugs.has(s.slug),
  );
  if (scenarios.length === 0) {
    console.error("No matching scenarios found. Available:", STARTER_SCENARIOS.map((s) => s.slug).join(", "));
    process.exit(1);
  }

  console.log(`Recording ${scenarios.length} help video(s) from ${BASE} (TTS: ${useTts ? "auto" : "off"}, upload: ${uploadMode})`);
  const browser = await chromium.launch({ headless: !headed });

  // Authenticate once and reuse cookies/storage across each per-video recording context
  const authContext = await browser.newContext({
    viewport: { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT },
  });
  const storageState = await authenticateContext(authContext);
  await authContext.close();

  const generatedMeta = readGeneratedMeta();
  const workRoot = path.join(ROOT, ".cache/help-recordings");
  mkdirSync(workRoot, { recursive: true });

  for (const scenario of scenarios) {
    console.log(`\n==> [${scenario.slug}] Preparing narration...`);
    const tts = await prepareStepNarration(scenario.steps, { enabled: useTts, voice: TTS_VOICE });
    console.log(`    TTS mode: ${tts.usedTts ? tts.provider : "silent paced + WebVTT"}`);

    const scenarioWorkDir = path.join(workRoot, scenario.slug);
    rmSync(scenarioWorkDir, { recursive: true, force: true });
    mkdirSync(scenarioWorkDir, { recursive: true });

    const contextCreatedMs = Date.now();
    const recContext = await browser.newContext({
      storageState,
      viewport: { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: scenarioWorkDir,
        size: { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT },
      },
    });

    const page = await recContext.newPage();
    await injectStudioCursor(page);
    await page.addInitScript(() => {
      localStorage.setItem(
        "aural_onboarding_tour",
        JSON.stringify({ currentStep: 0, completed: true, dismissed: true }),
      );
    });

    const director = new StudioDirector(page, contextCreatedMs);
    await page.goto(`${BASE}${scenario.route}`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await waitForAppReady(page);

    // Begin timed walkthrough after page settles so preamble is cleanly trimmed
    director.markActionStart();
    await director.setCursor(CAPTURE_WIDTH * 0.5, CAPTURE_HEIGHT * 0.45);

    for (let i = 0; i < scenario.steps.length; i++) {
      const stepDef = scenario.steps[i];
      const ttsStep = tts.steps[i];
      console.log(`    Step ${i + 1}/${scenario.steps.length}: ${stepDef.title}`);
      await director.step(
        {
          id: stepDef.id,
          title: stepDef.title,
          narration: ttsStep.narration,
          audioPath: ttsStep.audioPath,
          durationSec: ttsStep.durationSec,
        },
        async (dir) => {
          await stepDef.run(page, dir);
        },
      );
    }

    await director.resetZoom({ easeSec: 0.4 });
    await page.waitForTimeout(500);

    const timeline = director.exportTimeline();
    const videoHandle = page.video();
    await page.close();
    const rawWebmPath = await videoHandle.path();
    await recContext.close();

    console.log(`    Post-processing 1080p 30fps (zoom keyframes: ${timeline.keyframes.length})...`);
    const artifacts = postProcessRecording({
      rawWebmPath,
      outputDir: scenarioWorkDir,
      timeline,
      slug: scenario.slug,
    });

    if (uploadMode === "remote") {
      await uploadRemote(scenario.slug, artifacts);
      console.log(`    Uploaded remotely to ${BASE}/api/admin/help-videos/upload`);
    } else {
      const dest = writeLocalStorage(scenario.slug, artifacts);
      console.log(`    Saved to local storage: ${dest}`);
    }

    generatedMeta[scenario.slug] = {
      durationSec: artifacts.meta.durationSec,
      width: artifacts.meta.width,
      height: artifacts.meta.height,
      fps: artifacts.meta.fps,
      hasCaptions: true,
      hasPoster: true,
      recordedAt: artifacts.meta.recordedAt,
      chapters: artifacts.meta.chapters,
    };
  }

  writeFileSync(GENERATED_META_PATH, JSON.stringify(generatedMeta, null, 2) + "\n", "utf8");
  await browser.close();
  console.log("\nDone! Updated src/content/help-videos.generated.json");
}

main().catch((err) => {
  console.error("help:record failed:", err);
  process.exit(1);
});
