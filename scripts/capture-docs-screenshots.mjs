// Regenerates the screenshots used by /docs (public/images/docs/*.webp) from a running dev app.
//   APP_URL=http://127.0.0.1:3000 SHOT_EMAIL=... SHOT_PASS=... node scripts/capture-docs-screenshots.mjs [name ...]
// Pass file names (without .webp) to capture only those.
import { chromium } from "playwright";
import { mkdirSync, unlinkSync, existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const docs = join(root, "public/images/docs");
mkdirSync(docs, { recursive: true });

const BASE = process.env.APP_URL || "http://127.0.0.1:3000";
const EMAIL = process.env.SHOT_EMAIL || "user@user.com";
const PASS = process.env.SHOT_PASS || "Skillmark123!";
const only = new Set(process.argv.slice(2));

function toWebp(pngPath, webpPath, width = 1600) {
  execFileSync("magick", [pngPath, "-resize", `${width}x>`, "-quality", "88", webpPath]);
  if (existsSync(pngPath)) unlinkSync(pngPath);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1.5,
});

const loginRes = await context.request.post(`${BASE}/api/auth/login`, {
  data: { email: EMAIL, password: PASS },
});
if (!loginRes.ok()) {
  console.error("login failed", loginRes.status(), await loginRes.text());
  process.exit(1);
}

const page = await context.newPage();
await page.addInitScript(() => {
  localStorage.setItem(
    "aural_onboarding_tour",
    JSON.stringify({ currentStep: 0, completed: true, dismissed: true }),
  );
});

async function ready(p) {
  await p.waitForSelector("text=Integrations", { timeout: 20000 }).catch(() => {});
  const remind = p.getByText("Remind me next time");
  if (await remind.isVisible().catch(() => false)) await remind.click();
  await p.waitForTimeout(400);
}

async function snap(name, { wait = 2200, fullPage = false } = {}) {
  await page.waitForTimeout(wait);
  const png = join(docs, `${name}.tmp.png`);
  await page.screenshot({ path: png, fullPage });
  toWebp(png, join(docs, `${name}.webp`));
  console.log("ok", name);
}

async function shot(name, route, opts = {}) {
  if (only.size && !only.has(name)) return;
  try {
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle", timeout: 90000 });
    await ready(page);
    if (opts.before) await opts.before(page);
    await snap(name, opts);
  } catch (e) {
    console.warn("fail", name, e.message);
  }
}

// Login page is public, so use a clean (logged-out) context for it.
if (!only.size || only.has("register")) {
  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  const p = await anon.newPage();
  await p.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 90000 });
  await p.waitForTimeout(2000);
  const png = join(docs, "register.tmp.png");
  await p.screenshot({ path: png });
  toWebp(png, join(docs, "register.webp"));
  console.log("ok register");
  await anon.close();
}

// Organization picker (also sets the active-org cookie so later pages render normally).
await shot("org-picker", "/organizations?pick=1&next=%2Fdashboard");
await page.goto(`${BASE}/organizations?pick=1&next=%2Fdashboard`, { waitUntil: "networkidle", timeout: 90000 });
await page.locator('[role="button"]').filter({ hasText: /members/ }).first().click();
await page.waitForURL("**/dashboard", { timeout: 90000 });

await shot("dashboard", "/dashboard");
await shot("interviews-list", "/interviews");
await shot("interview-new-ai", "/interviews/new");
await shot("interview-new-manual", "/interviews/new", {
  before: async (p) => {
    await p.getByRole("tab", { name: /manual/i }).click().catch(() => {});
  },
});
await shot("batch-new", "/interviews/new?tab=bulk");
await shot("batches-list", "/batches");
await shot("sessions-list", "/sessions");
await shot("round-two-list", "/round-two");
await shot("integrations", "/integrations");
await shot("interview-forms", "/integrations/forms");
await shot("developers", "/developers");
await shot("account-settings", "/account");
await shot("ai-settings", "/settings/ai");
await shot("ai-studio", "/settings/ai/studio");
await shot("ai-usage", "/settings/ai/usage");
await shot("access", "/settings/access");
await shot("api-keys", "/settings/api-keys");
await shot("usage", "/usage");
await shot("question-library", "/questions");
await shot("org-members", "/org/settings/members");

// Batch detail + send-invites dialog.
try {
  await page.goto(`${BASE}/batches`, { waitUntil: "networkidle" });
  await ready(page);
  const href = await page.locator('a[href^="/batches/"]').first().getAttribute("href");
  if (href) {
    if (!only.size || only.has("batch-detail")) {
      await page.goto(`${BASE}${href}`, { waitUntil: "networkidle" });
      await ready(page);
      await snap("batch-detail");
    }
    if (!only.size || only.has("send-invites")) {
      await page.goto(`${BASE}${href}`, { waitUntil: "networkidle" });
      await ready(page);
      await page.getByRole("button", { name: /send to (all|unsent)/i }).first().click();
      await page.waitForSelector("text=Delivery Channel", { timeout: 10000 });
      await snap("send-invites", { wait: 1200 });
    }
  }
} catch (e) {
  console.warn("batch shots skipped", e.message);
}

// Interview editor tabs.
try {
  await page.goto(`${BASE}/interviews`, { waitUntil: "networkidle" });
  await ready(page);
  const href = await page
    .locator('a[href*="/interviews/"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute("href")).find((h) => h && /\/interviews\/[0-9a-f-]{20,}/i.test(h)));
  const id = href?.split("/interviews/")[1]?.split(/[/?#]/)[0];
  if (id) {
    await shot("interview-edit-content", `/interviews/${id}/edit`);
    await shot("interview-edit-settings", `/interviews/${id}/edit/settings`);
    await shot("interview-edit-sessions", `/interviews/${id}/edit/sessions`);
    await shot("sessions-add-dropdown", `/interviews/${id}/edit/sessions`, {
      before: async (p) => {
        await p.getByRole("button", { name: /add/i }).first().click().catch(() => {});
      },
    });
  }
} catch (e) {
  console.warn("interview edit shots skipped", e.message);
}

// AI assistant side panel.
if (!only.size || only.has("ai-assistant")) {
  try {
    await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
    await ready(page);
    await page.keyboard.press("Control+/");
    await page.waitForSelector("text=Co-pilot", { timeout: 15000 });
    await snap("ai-assistant", { wait: 1500 });
  } catch (e) {
    console.warn("ai-assistant shot skipped", e.message);
  }
}

await browser.close();
console.log("done");
