/**
 * Starter pack Playwright walkthrough scenarios (5 core workspace screens, 7 videos).
 * Each scenario's `slug` and step `id`s match `src/content/help-videos.ts`.
 */

async function dismissPrompts(page) {
  const remind = page.getByText("Remind me next time");
  if (await remind.isVisible().catch(() => false)) {
    await remind.click().catch(() => {});
  }
  await page.waitForTimeout(350);
}

export const STARTER_SCENARIOS = [
  {
    slug: "dashboard-overview",
    route: "/dashboard",
    steps: [
      {
        id: "overview",
        title: "Workspace metrics & navigation",
        narration:
          "Welcome to your SkillMark dashboard. At the top you can scan active interviews, completed sessions, and candidate progress at a glance.",
        run: async (page, director) => {
          await dismissPrompts(page);
          await director.moveToPoint(520, 260, { durationMs: 500 });
          await director.zoomTo("main", { scale: 1.18 });
          await director.moveToPoint(920, 260, { durationMs: 700 });
          await director.resetZoom();
        },
      },
      {
        id: "switchers",
        title: "Project switcher & header tools",
        narration:
          "Use the top bar to switch projects, run quick Command K search, open screen help videos with the bulb icon, or ask the AI Assistant.",
        run: async (page, director) => {
          const header = page.locator("header").first();
          await director.zoomTo(header, { scale: 1.32 });
          const searchBtn = page.getByTitle(/Command Palette/i).first();
          if (await searchBtn.isVisible().catch(() => false)) {
            await director.moveTo(searchBtn, { durationMs: 550 });
          }
          const helpBtn = page.getByLabel(/Help videos/i).first();
          if (await helpBtn.isVisible().catch(() => false)) {
            await director.moveTo(helpBtn, { durationMs: 550 });
          }
          await director.resetZoom();
        },
      },
      {
        id: "recent-activity",
        title: "Recent sessions & quick actions",
        narration:
          "From the sidebar or dashboard cards, jump straight into creating a new AI interview or reviewing recent candidate sessions.",
        run: async (page, director) => {
          const navLink = page.locator("aside a[href='/interviews']").first();
          await director.zoomTo(navLink, { scale: 1.34 });
          await director.moveTo(navLink, { durationMs: 600 });
          await director.resetZoom();
        },
      },
    ],
  },
  {
    slug: "interviews-create-ai",
    route: "/interviews/new",
    steps: [
      {
        id: "open-new",
        title: "Open the interview builder",
        narration:
          "Open New Interview to generate a structured AI interview in seconds from a job title and role description.",
        run: async (page, director) => {
          await dismissPrompts(page);
          await director.moveToPoint(760, 240, { durationMs: 500 });
        },
      },
      {
        id: "configure-role",
        title: "Fill role details & AI generation options",
        narration:
          "Enter the target role, paste your job requirements, and pick interview mode and language settings so AI generates focused questions.",
        run: async (page, director) => {
          const firstInput = page.locator("main input, main textarea").first();
          if (await firstInput.isVisible().catch(() => false)) {
            await director.zoomTo(firstInput, { scale: 1.32 });
            await director.click(firstInput);
          } else {
            await director.zoomToPoint(1100, 520, { scale: 1.25 });
          }
          await director.resetZoom();
        },
      },
      {
        id: "review-create",
        title: "Review modes & switch tabs",
        narration:
          "You can also switch between AI-generated, Manual, and Bulk setup tabs at the top before saving and publishing your template.",
        run: async (page, director) => {
          const manualTab = page.getByRole("tab", { name: /manual/i }).first();
          if (await manualTab.isVisible().catch(() => false)) {
            await director.zoomTo(manualTab, { scale: 1.35 });
            await director.click(manualTab);
            await page.waitForTimeout(500);
          }
          await director.resetZoom();
        },
      },
    ],
  },
  {
    slug: "interviews-manage-publish",
    route: "/interviews",
    steps: [
      {
        id: "browse-list",
        title: "Browse & filter interviews",
        narration:
          "The Interviews screen lists every template in your active project along with status badges and candidate session counts.",
        run: async (page, director) => {
          await dismissPrompts(page);
          await director.moveToPoint(780, 260, { durationMs: 500 });
          await director.zoomTo("main", { scale: 1.18 });
          await director.resetZoom();
        },
      },
      {
        id: "inspect-actions",
        title: "Open template details & actions",
        narration:
          "Select any interview card or row to edit questions, adjust scoring weights, or configure proctoring rules.",
        run: async (page, director) => {
          const firstLink = page.locator("main a[href*='/interviews/']").first();
          if (await firstLink.isVisible().catch(() => false)) {
            await director.zoomTo(firstLink, { scale: 1.32 });
            await director.moveTo(firstLink);
          }
          await director.resetZoom();
        },
      },
      {
        id: "share-link",
        title: "Prepare candidate invites",
        narration:
          "Use the Create button to spin up new interviews or attach any published template directly to a hiring batch.",
        run: async (page, director) => {
          const createBtn = page.locator("main a[href='/interviews/new'], main button").first();
          if (await createBtn.isVisible().catch(() => false)) {
            await director.zoomTo(createBtn, { scale: 1.34 });
            await director.moveTo(createBtn);
          }
          await director.resetZoom();
        },
      },
    ],
  },
  {
    slug: "batches-create-cv-import",
    route: "/batches",
    steps: [
      {
        id: "batches-overview",
        title: "Navigate hiring batches",
        narration:
          "Batches group bulk hiring cohorts linked to an interview template so you can manage dozens or hundreds of candidates together.",
        run: async (page, director) => {
          await dismissPrompts(page);
          await director.moveToPoint(780, 280, { durationMs: 500 });
        },
      },
      {
        id: "batch-detail",
        title: "Inspect candidate list & CV parsing",
        narration:
          "Uploaded PDF and DOCX resumes are parsed automatically into candidate profiles with skills, experience, and tailored questions.",
        run: async (page, director) => {
          const batchLink = page.locator("main a[href*='/batches/']").first();
          if (await batchLink.isVisible().catch(() => false)) {
            await director.zoomTo(batchLink, { scale: 1.32 });
            await director.click(batchLink);
            await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
          }
          await director.resetZoom();
        },
      },
      {
        id: "new-bulk",
        title: "Start a new CV batch",
        narration:
          "Start a new cohort anytime from Batches to upload candidate CVs and prepare automated interview links.",
        run: async (page, director) => {
          await director.moveToPoint(1200, 240, { durationMs: 600 });
        },
      },
    ],
  },
  {
    slug: "batches-send-invites",
    route: "/batches",
    steps: [
      {
        id: "open-batch",
        title: "Open a cohort & filter candidates",
        narration:
          "Open any hiring batch to view candidate readiness and select who should receive an interview invitation.",
        run: async (page, director) => {
          await dismissPrompts(page);
          const batchLink = page.locator("main a[href*='/batches/']").first();
          if (await batchLink.isVisible().catch(() => false)) {
            await director.zoomTo(batchLink, { scale: 1.3 });
            await director.click(batchLink);
            await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
          }
          await director.resetZoom();
        },
      },
      {
        id: "invite-channels",
        title: "Configure invite delivery options",
        narration:
          "Click Send Invites to dispatch personalized Email or WhatsApp invitations with direct interview access links.",
        run: async (page, director) => {
          const sendBtn = page.getByRole("button", { name: /send invite/i }).first();
          if (await sendBtn.isVisible().catch(() => false)) {
            await director.zoomTo(sendBtn, { scale: 1.35 });
            await director.moveTo(sendBtn);
          } else {
            await director.zoomToPoint(1320, 260, { scale: 1.25 });
          }
          await director.resetZoom();
        },
      },
      {
        id: "track-status",
        title: "Monitor invite & completion state",
        narration:
          "Track invited, in-progress, and completed statuses live in the candidate table alongside automatic follow-up status.",
        run: async (page, director) => {
          const table = page.locator("main table").first();
          if (await table.isVisible().catch(() => false)) {
            await director.zoomTo(table, { scale: 1.22 });
          }
          await director.resetZoom();
        },
      },
    ],
  },
  {
    slug: "sessions-review-reports",
    route: "/sessions",
    steps: [
      {
        id: "sessions-table",
        title: "Filter & scan candidate sessions",
        narration:
          "On the Sessions screen, filter candidate attempts by status, interview template, or score to surface top applicants fast.",
        run: async (page, director) => {
          await dismissPrompts(page);
          await director.zoomTo("main", { scale: 1.18 });
          await director.moveToPoint(860, 290, { durationMs: 600 });
          await director.resetZoom();
        },
      },
      {
        id: "open-report",
        title: "Inspect scorecard & summary",
        narration:
          "Open any completed session to review the AI evaluation scorecard, strengths, risk signals, and overall hiring recommendation.",
        run: async (page, director) => {
          const sessionLink = page.locator("main a[href*='/sessions/']").first();
          if (await sessionLink.isVisible().catch(() => false)) {
            await director.zoomTo(sessionLink, { scale: 1.32 });
            await director.click(sessionLink);
            await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
          }
          await director.resetZoom();
        },
      },
      {
        id: "transcript-decision",
        title: "Review transcript & hiring decision",
        narration:
          "Inspect the full Q and A transcript and recording before recording your shortlist, Round 2, or rejection decision.",
        run: async (page, director) => {
          await director.moveToPoint(1100, 480, { durationMs: 600 });
        },
      },
    ],
  },
  {
    slug: "settings-ai-byok-studio",
    route: "/settings/ai",
    steps: [
      {
        id: "provider-keys",
        title: "Manage provider keys (BYOK)",
        narration:
          "Under AI Settings, connect your own API keys for OpenAI, Gemini, Groq, Anthropic, or NVIDIA with free and paid tier ordering.",
        run: async (page, director) => {
          await dismissPrompts(page);
          await director.zoomTo("main", { scale: 1.2 });
          await director.moveToPoint(920, 340, { durationMs: 600 });
          await director.resetZoom();
        },
      },
      {
        id: "open-studio",
        title: "Open AI Studio workload routing",
        narration:
          "Open AI Studio to configure ordered provider and model failover chains for screening, reports, CV parsing, and live voice.",
        run: async (page, director) => {
          const studioLink = page.locator("a[href='/settings/ai/studio']").first();
          if (await studioLink.isVisible().catch(() => false)) {
            await director.zoomTo(studioLink, { scale: 1.35 });
            await director.click(studioLink);
            await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
          }
          await director.resetZoom();
        },
      },
      {
        id: "usage-check",
        title: "Monitor token usage & costs",
        narration:
          "Switch to AI Usage anytime to monitor token volume, provider latency, and cost breakdown across your workspace.",
        run: async (page, director) => {
          const usageLink = page.locator("a[href='/settings/ai/usage']").first();
          if (await usageLink.isVisible().catch(() => false)) {
            await director.zoomTo(usageLink, { scale: 1.34 });
            await director.moveTo(usageLink);
          }
          await director.resetZoom();
        },
      },
    ],
  },
];
