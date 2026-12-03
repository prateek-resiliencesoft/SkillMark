import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  findHelpVideo,
  formatDuration,
  getScreenForPathname,
  getVideosByScreen,
  HELP_VIDEOS,
  parseWebVtt,
  searchHelpVideos,
} from "../src/content/help-videos";
import { parseMarkdownBlocks } from "../src/lib/assistant/markdown-blocks";

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "skillmark-help-videos-"));
process.env.STORAGE_DIR = tmpDir;

test.after(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

test("route matching resolves exact, nested, and dynamic screen paths", () => {
  assert.equal(getScreenForPathname("/dashboard")?.id, "dashboard");
  assert.equal(getScreenForPathname("/interviews/new")?.id, "interviews");
  assert.equal(getScreenForPathname("/interviews/abc-123/edit")?.id, "interviews");
  assert.equal(getScreenForPathname("/batches/b-42")?.id, "batches");
  assert.equal(getScreenForPathname("/sessions/s-99")?.id, "sessions");
  assert.equal(getScreenForPathname("/settings/ai/studio")?.id, "settings-ai");
  assert.equal(getScreenForPathname("/unknown-route"), undefined);
});

test("getVideosByScreen pins current screen first and filters by permission", () => {
  const pinned = getVideosByScreen({ currentScreenId: "sessions" });
  assert.equal(pinned[0]?.screen.id, "sessions");

  const noAiKeys = getVideosByScreen({
    can: (perm) => perm !== "ai_keys.manage",
  });
  assert.equal(
    noAiKeys.some((g) => g.screen.id === "settings-ai"),
    false,
  );
});

test("searchHelpVideos matches titles, keywords, screen tags, and chapters", () => {
  const byokHits = searchHelpVideos("BYOK failover");
  assert.ok(byokHits.some((v) => v.slug === "settings-ai-byok-studio"));

  const batchHits = searchHelpVideos("WhatsApp invites", { screenId: "batches" });
  assert.ok(batchHits.some((v) => v.slug === "batches-send-invites"));
  assert.equal(batchHits.every((v) => v.screenId === "batches"), true);

  assert.equal(formatDuration(95), "1:35");
  assert.equal(findHelpVideo("dashboard-overview")?.screenId, "dashboard");
});

test("parseMarkdownBlocks parses help-video directives and falls back safely", () => {
  const md = [
    "Watch this walkthrough:",
    "",
    "```help-video",
    "dashboard-overview@12",
    "```",
    "",
    "```help-video",
    '{"slug":"batches-send-invites","startSec":5}',
    "```",
    "",
    "```help-video",
    "../bad/path",
    "```",
  ].join("\n");

  const blocks = parseMarkdownBlocks(md);
  const videoBlocks = blocks.filter((b) => b.type === "help_video");
  assert.equal(videoBlocks.length, 2);
  assert.deepEqual(videoBlocks[0], { type: "help_video", slug: "dashboard-overview", startSec: 12 });
  assert.deepEqual(videoBlocks[1], { type: "help_video", slug: "batches-send-invites", startSec: 5 });

  // Invalid path stays a harmless code block, never a help_video
  const codeBlocks = blocks.filter((b) => b.type === "code");
  assert.equal(codeBlocks.length, 1);
});

test("help-videos streaming endpoints support 200, 206 Range, 416, assets, and reject traversal", async () => {
  const { writeHelpVideoAsset } = await import("../src/lib/help-videos-storage");
  const videoRoute = await import("../src/app/api/help-videos/[slug]/route");
  const assetRoute = await import("../src/app/api/help-videos/[slug]/[asset]/route");

  const slug = HELP_VIDEOS[0].slug;
  const payload = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz");
  await writeHelpVideoAsset(slug, "video.mp4", payload);
  await writeHelpVideoAsset(
    slug,
    "captions.vtt",
    Buffer.from("WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\nHello\n"),
  );

  // Full 200
  const fullRes = await videoRoute.GET(new Request(`http://localhost/api/help-videos/${slug}`), {
    params: { slug },
  });
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.headers.get("accept-ranges"), "bytes");
  assert.equal(Buffer.from(await fullRes.arrayBuffer()).toString(), payload.toString());

  // Partial 206
  const rangeRes = await videoRoute.GET(
    new Request(`http://localhost/api/help-videos/${slug}`, { headers: { range: "bytes=4-9" } }),
    { params: { slug } },
  );
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("content-range"), `bytes 4-9/${payload.length}`);
  assert.equal(Buffer.from(await rangeRes.arrayBuffer()).toString(), "456789");

  // Invalid Range 416
  const badRange = await videoRoute.GET(
    new Request(`http://localhost/api/help-videos/${slug}`, { headers: { range: "bytes=999-1000" } }),
    { params: { slug } },
  );
  assert.equal(badRange.status, 416);

  // Unknown / traversal slug rejected with 404
  const traversal = await videoRoute.GET(new Request("http://localhost/api/help-videos/..%2Fsecret"), {
    params: { slug: "../secret" },
  });
  assert.equal(traversal.status, 404);

  // Captions asset served with text/vtt
  const vttRes = await assetRoute.GET(
    new Request(`http://localhost/api/help-videos/${slug}/captions.vtt`),
    { params: { slug, asset: "captions.vtt" } },
  );
  assert.equal(vttRes.status, 200);
  assert.match(vttRes.headers.get("content-type") || "", /text\/vtt/);
  assert.match(await vttRes.text(), /WEBVTT/);

  // Non-allowlisted asset rejected
  const blockedAsset = await assetRoute.GET(
    new Request(`http://localhost/api/help-videos/${slug}/video.mp4`),
    { params: { slug, asset: "video.mp4" } },
  );
  assert.equal(blockedAsset.status, 404);
});

test("buildWebVtt and parseWebVtt roundtrip cleanly and buildZoompanExpressions produces valid expressions", async () => {
  const { buildWebVtt, buildZoompanExpressions } = await import("../scripts/help-video-postprocess.mjs");

  const vtt = buildWebVtt([
    { id: "s1", title: "Step 1", narration: "Open the dashboard overview.", startSec: 0, endSec: 4.5 },
    { id: "s2", title: "Step 2", narration: "Click Ask AI in the header.", startSec: 4.5, endSec: 9.25 },
  ]);
  const cues = parseWebVtt(vtt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, "Open the dashboard overview.");
  assert.equal(cues[1].startSec, 4.5);
  assert.equal(cues[1].endSec, 9.25);

  const exprs = buildZoompanExpressions(
    [
      { tSec: 0, zoom: 1.0, cx: 1280, cy: 720, easeSec: 0.5 },
      { tSec: 2, zoom: 1.35, cx: 800, cy: 400, easeSec: 0.6 },
      { tSec: 5, zoom: 1.0, cx: 1280, cy: 720, easeSec: 0.5 },
    ],
    30,
    2560,
    1440,
  );
  assert.match(exprs.zExpr, /if\(lt\(in,60\)/);
  assert.match(exprs.xExpr, /iw\/\(2\*zoom\)/);
  assert.match(exprs.yExpr, /ih\/\(2\*zoom\)/);
});

test("buildKnowledgeCorpus indexes all help videos with help_video source", async () => {
  const { buildKnowledgeCorpus } = await import("../src/lib/assistant/corpus");
  const corpus = await buildKnowledgeCorpus();
  const videoDocs = corpus.filter((d) => d.source === "help_video");
  assert.equal(videoDocs.length, HELP_VIDEOS.length);
  const dash = videoDocs.find((d) => d.id === "video:dashboard-overview");
  assert.ok(dash);
  assert.equal(dash.url, "/help?video=dashboard-overview");
  assert.match(dash.content, /Video Slug: dashboard-overview/);
});
