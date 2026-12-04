import type { Permission } from "@/lib/org-permissions";
import generatedMetaRaw from "./help-videos.generated.json";

export type HelpScreenIconKey =
  | "dashboard"
  | "interviews"
  | "batches"
  | "sessions"
  | "settings-ai";

export interface HelpScreenTag {
  id: string;
  /** Uppercase eyebrow label (e.g. "WORKSPACE HOME") */
  heading: string;
  /** Primary display name shown in dropdown headers and filter chips */
  title: string;
  /** Concise explanation shown beneath the screen heading */
  subtitle: string;
  /** Route patterns matched against `usePathname()`. Supports prefix and `[param]` segments. */
  routes: string[];
  icon: HelpScreenIconKey;
  permission?: Permission;
  order: number;
}

export interface HelpVideoChapter {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  summary: string;
}

export interface HelpVideoGeneratedMeta {
  durationSec: number;
  hasCaptions?: boolean;
  hasPoster?: boolean;
  recordedAt?: string;
  width?: number;
  height?: number;
  fps?: number;
  chapters?: Array<{ id: string; startSec: number; endSec: number }>;
}

export interface HelpVideoItem {
  slug: string;
  screenId: string;
  title: string;
  subtitle: string;
  description: string;
  keywords: string[];
  /** Main in-app route this video walks through */
  primaryRoute: string;
  relatedDocUrl?: string;
  isNew?: boolean;
  /** Estimated duration in seconds (overridden by recorded metadata when available) */
  durationSec: number;
  chapters: HelpVideoChapter[];
}

export interface ResolvedHelpVideo extends HelpVideoItem {
  screen: HelpScreenTag;
  videoUrl: string;
  posterUrl: string;
  captionsUrl: string;
  hasRecording: boolean;
  hasCaptions: boolean;
  hasPoster: boolean;
  recordedAt?: string;
}

export interface WebVttCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export const HELP_SCREEN_TAGS: HelpScreenTag[] = [
  {
    id: "dashboard",
    heading: "WORKSPACE HOME",
    title: "Dashboard",
    subtitle: "Monitor active hiring metrics, recent candidate activity, and jump straight into creating interviews.",
    routes: ["/dashboard"],
    icon: "dashboard",
    order: 1,
  },
  {
    id: "interviews",
    heading: "INTERVIEW DESIGN",
    title: "Interviews",
    subtitle: "Generate structured AI interviews, configure scoring rules, customize questions, and publish candidate links.",
    routes: ["/interviews", "/interviews/new", "/interviews/[id]", "/interviews/[id]/edit"],
    icon: "interviews",
    permission: "interviews.view",
    order: 2,
  },
  {
    id: "batches",
    heading: "COHORT HIRING",
    title: "Batches & Invites",
    subtitle: "Bulk-import candidate CVs, organize hiring cohorts, and dispatch Email or WhatsApp invitations.",
    routes: ["/batches", "/batches/[id]"],
    icon: "batches",
    permission: "batches.view",
    order: 3,
  },
  {
    id: "sessions",
    heading: "EVALUATION",
    title: "Sessions & Reports",
    subtitle: "Inspect AI scorecards, review full transcripts and recordings, and make shortlist or rejection decisions.",
    routes: ["/sessions", "/sessions/[id]"],
    icon: "sessions",
    permission: "sessions.view",
    order: 4,
  },
  {
    id: "settings-ai",
    heading: "AI CONFIGURATION",
    title: "AI Settings & Studio",
    subtitle: "Add BYOK provider keys across OpenAI, Gemini, Groq, and Anthropic, and configure workload failover chains.",
    routes: ["/settings/ai", "/settings/ai/studio", "/settings/ai/usage"],
    icon: "settings-ai",
    permission: "ai_keys.manage",
    order: 5,
  },
];

const RAW_HELP_VIDEOS: HelpVideoItem[] = [
  {
    slug: "dashboard-overview",
    screenId: "dashboard",
    title: "Dashboard Overview & Quick Actions",
    subtitle: "Navigate KPI cards, project filters, and quick-create flows from your workspace home.",
    description:
      "A concise walkthrough of the Dashboard: switching organizations and projects, reading active interview metrics, inspecting recent candidate activity, and launching new interviews or batches in one click.",
    keywords: ["dashboard", "home", "metrics", "kpi", "overview", "project switcher", "quick actions"],
    primaryRoute: "/dashboard",
    relatedDocUrl: "/docs",
    isNew: true,
    durationSec: 28,
    chapters: [
      {
        id: "overview",
        title: "Workspace metrics & navigation",
        startSec: 0,
        endSec: 10,
        summary: "Inspect top-level interview counts, completion rates, and sidebar navigation.",
      },
      {
        id: "switchers",
        title: "Project switcher & header tools",
        startSec: 10,
        endSec: 19,
        summary: "Switch active projects and access Command Search, Ask AI, and Help Videos.",
      },
      {
        id: "recent-activity",
        title: "Recent sessions & quick actions",
        startSec: 19,
        endSec: 28,
        summary: "Jump straight into active interviews or create a new template.",
      },
    ],
  },
  {
    slug: "interviews-create-ai",
    screenId: "interviews",
    title: "Creating an AI Interview",
    subtitle: "Generate role-specific interview questions and rubric settings from a job prompt.",
    description:
      "Learn how to create a new AI interview from the Interviews screen: define role context, choose interview mode and language, generate tailored questions with AI, and prepare it for candidates.",
    keywords: ["create interview", "new interview", "ai generator", "job description", "questions", "interviews"],
    primaryRoute: "/interviews/new",
    relatedDocUrl: "/docs",
    isNew: true,
    durationSec: 34,
    chapters: [
      {
        id: "open-new",
        title: "Open the interview builder",
        startSec: 0,
        endSec: 11,
        summary: "Navigate from Interviews to the New Interview studio.",
      },
      {
        id: "configure-role",
        title: "Fill role details & AI generation options",
        startSec: 11,
        endSec: 23,
        summary: "Enter role title, description, interview format, and question preferences.",
      },
      {
        id: "review-create",
        title: "Review modes & switch tabs",
        startSec: 23,
        endSec: 34,
        summary: "Compare AI-generated, Manual, and Bulk setup tabs before saving.",
      },
    ],
  },
  {
    slug: "interviews-manage-publish",
    screenId: "interviews",
    title: "Managing Interviews & Sharing Links",
    subtitle: "Filter templates, inspect interview details, and share candidate invite links.",
    description:
      "See how to browse your project interviews, filter by status, open an interview configuration to review questions and settings, and copy or share candidate links.",
    keywords: ["manage interviews", "publish", "share link", "edit interview", "template", "questions"],
    primaryRoute: "/interviews",
    relatedDocUrl: "/docs",
    durationSec: 26,
    chapters: [
      {
        id: "browse-list",
        title: "Browse & filter interviews",
        startSec: 0,
        endSec: 9,
        summary: "Scan active interviews, status badges, and candidate counts.",
      },
      {
        id: "inspect-actions",
        title: "Open template details & actions",
        startSec: 9,
        endSec: 18,
        summary: "Inspect interview actions, edit questions, and review settings.",
      },
      {
        id: "share-link",
        title: "Prepare candidate invites",
        startSec: 18,
        endSec: 26,
        summary: "Copy the interview link or attach the template to a hiring batch.",
      },
    ],
  },
  {
    slug: "batches-create-cv-import",
    screenId: "batches",
    title: "Organizing Batches & Importing CVs",
    subtitle: "Group hiring cohorts and parse PDF or DOCX resumes into structured candidate profiles.",
    description:
      "Walk through the Batches workspace: review existing hiring cohorts, understand how CV uploads automatically extract skills and tailored questions, and launch a new bulk cohort.",
    keywords: ["batches", "cv import", "resume upload", "bulk hiring", "candidates", "cohort"],
    primaryRoute: "/batches",
    relatedDocUrl: "/docs",
    isNew: true,
    durationSec: 30,
    chapters: [
      {
        id: "batches-overview",
        title: "Navigate hiring batches",
        startSec: 0,
        endSec: 10,
        summary: "View active batches, candidate completion counts, and linked interviews.",
      },
      {
        id: "batch-detail",
        title: "Inspect candidate list & CV parsing",
        startSec: 10,
        endSec: 21,
        summary: "Open a batch to review parsed candidate profiles and readiness status.",
      },
      {
        id: "new-bulk",
        title: "Start a new CV batch",
        startSec: 21,
        endSec: 30,
        summary: "Use the bulk creation workflow to upload resumes and generate invites.",
      },
    ],
  },
  {
    slug: "batches-send-invites",
    screenId: "batches",
    title: "Sending Email & WhatsApp Invites",
    subtitle: "Dispatch candidate invitations and monitor delivery and follow-up status.",
    description:
      "Learn how to trigger batch invitations over Email or WhatsApp, track invited versus completed candidates, and review follow-up controls inside a batch.",
    keywords: ["invites", "email", "whatsapp", "send invites", "follow up", "batch candidates"],
    primaryRoute: "/batches",
    relatedDocUrl: "/docs",
    durationSec: 25,
    chapters: [
      {
        id: "open-batch",
        title: "Open a cohort & filter candidates",
        startSec: 0,
        endSec: 9,
        summary: "Select candidates ready to receive their interview link.",
      },
      {
        id: "invite-channels",
        title: "Configure invite delivery options",
        startSec: 9,
        endSec: 18,
        summary: "Choose Email or WhatsApp channels and preview invite links.",
      },
      {
        id: "track-status",
        title: "Monitor invite & completion state",
        startSec: 18,
        endSec: 25,
        summary: "Track opened, in-progress, and completed statuses directly in the batch table.",
      },
    ],
  },
  {
    slug: "sessions-review-reports",
    screenId: "sessions",
    title: "Reviewing Candidate Scorecards & Recordings",
    subtitle: "Filter completed sessions, inspect AI rubric scores, and replay candidate responses.",
    description:
      "See how to evaluate candidates on the Sessions screen: filter by status or interview, open a session report, examine AI strengths and rubric scores, and review transcripts and media.",
    keywords: ["sessions", "reports", "scorecard", "transcript", "recording", "candidate evaluation", "shortlist"],
    primaryRoute: "/sessions",
    relatedDocUrl: "/docs",
    isNew: true,
    durationSec: 32,
    chapters: [
      {
        id: "sessions-table",
        title: "Filter & scan candidate sessions",
        startSec: 0,
        endSec: 11,
        summary: "Filter sessions by status, score, or interview template.",
      },
      {
        id: "open-report",
        title: "Inspect scorecard & summary",
        startSec: 11,
        endSec: 22,
        summary: "Open a candidate session to check overall score, breakdown, and recommendation.",
      },
      {
        id: "transcript-decision",
        title: "Review transcript & hiring decision",
        startSec: 22,
        endSec: 32,
        summary: "Verify answers in the transcript and record shortlist or follow-up decisions.",
      },
    ],
  },
  {
    slug: "settings-ai-byok-studio",
    screenId: "settings-ai",
    title: "Configuring BYOK AI Keys & Failover Studio",
    subtitle: "Add provider keys and set ordered model routing chains for every AI workload.",
    description:
      "Configure your organization's Bring Your Own Key setup under AI Settings: inspect supported providers (OpenAI, Gemini, Groq, Anthropic, NVIDIA), verify key health, and open AI Studio to route workloads with automatic failover.",
    keywords: ["ai settings", "byok", "api keys", "openai", "gemini", "groq", "anthropic", "ai studio", "failover", "routing"],
    primaryRoute: "/settings/ai",
    relatedDocUrl: "/docs",
    isNew: true,
    durationSec: 32,
    chapters: [
      {
        id: "provider-keys",
        title: "Manage provider keys (BYOK)",
        startSec: 0,
        endSec: 12,
        summary: "Review provider cards, free vs paid key tiers, and key ordering.",
      },
      {
        id: "open-studio",
        title: "Open AI Studio workload routing",
        startSec: 12,
        endSec: 23,
        summary: "Assign primary and fallback models per task such as screening, voice, and reports.",
      },
      {
        id: "usage-check",
        title: "Monitor token usage & costs",
        startSec: 23,
        endSec: 32,
        summary: "Jump to AI Usage to audit spend and failover reliability.",
      },
    ],
  },
];

const generatedMeta = generatedMetaRaw as Record<string, HelpVideoGeneratedMeta | undefined>;

const SCREEN_MAP = new Map<string, HelpScreenTag>(HELP_SCREEN_TAGS.map((s) => [s.id, s]));

function resolveVideo(item: HelpVideoItem): ResolvedHelpVideo {
  const screen = SCREEN_MAP.get(item.screenId) ?? HELP_SCREEN_TAGS[0];
  const meta = generatedMeta[item.slug];
  const chapterOverrides = new Map((meta?.chapters ?? []).map((c) => [c.id, c]));
  const chapters = item.chapters.map((ch) => {
    const ov = chapterOverrides.get(ch.id);
    return ov ? { ...ch, startSec: ov.startSec, endSec: ov.endSec } : ch;
  });

  return {
    ...item,
    screen,
    durationSec: meta?.durationSec ?? item.durationSec,
    chapters,
    videoUrl: `/api/help-videos/${encodeURIComponent(item.slug)}`,
    posterUrl: `/api/help-videos/${encodeURIComponent(item.slug)}/poster.webp`,
    captionsUrl: `/api/help-videos/${encodeURIComponent(item.slug)}/captions.vtt`,
    hasRecording: Boolean(meta?.recordedAt),
    hasCaptions: Boolean(meta?.hasCaptions),
    hasPoster: Boolean(meta?.hasPoster),
    recordedAt: meta?.recordedAt,
  };
}

export const HELP_VIDEOS: ResolvedHelpVideo[] = RAW_HELP_VIDEOS.map(resolveVideo);

const VIDEO_MAP = new Map<string, ResolvedHelpVideo>(HELP_VIDEOS.map((v) => [v.slug, v]));

export function findHelpVideo(slug: string | null | undefined): ResolvedHelpVideo | undefined {
  if (!slug) return undefined;
  return VIDEO_MAP.get(slug.trim());
}

export function findHelpScreen(screenId: string | null | undefined): HelpScreenTag | undefined {
  if (!screenId) return undefined;
  return SCREEN_MAP.get(screenId.trim());
}

/**
 * Matches a pathname against a route pattern supporting `[param]` wildcards
 * and exact or sub-path prefix matching. Returns specificity score (higher = better) or 0.
 */
export function matchRoutePattern(pathname: string, pattern: string): number {
  const cleanPath = (pathname.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  const cleanPattern = pattern.replace(/\/+$/, "") || "/";

  if (cleanPath === cleanPattern) return 1000 + cleanPattern.length;

  const pathParts = cleanPath.split("/").filter(Boolean);
  const patParts = cleanPattern.split("/").filter(Boolean);
  if (pathParts.length < patParts.length) return 0;

  let staticMatches = 0;
  for (let i = 0; i < patParts.length; i++) {
    const seg = patParts[i];
    if (seg.startsWith("[") && seg.endsWith("]")) {
      if (!pathParts[i]) return 0;
    } else if (seg === pathParts[i]) {
      staticMatches += 1;
    } else {
      return 0;
    }
  }

  const exactDepthBonus = pathParts.length === patParts.length ? 200 : 50;
  return exactDepthBonus + staticMatches * 20 + patParts.length;
}

export function getScreenForPathname(pathname: string | null | undefined): HelpScreenTag | undefined {
  if (!pathname) return undefined;
  let best: { screen: HelpScreenTag; score: number } | undefined;

  for (const screen of HELP_SCREEN_TAGS) {
    for (const pattern of screen.routes) {
      const score = matchRoutePattern(pathname, pattern);
      if (score > 0 && (!best || score > best.score)) {
        best = { screen, score };
      }
    }
  }

  return best?.screen;
}

export interface ScreenVideoGroup {
  screen: HelpScreenTag;
  videos: ResolvedHelpVideo[];
}

export function getVideosByScreen(
  options?: {
    currentScreenId?: string;
    can?: (perm: Permission) => boolean;
  },
): ScreenVideoGroup[] {
  const can = options?.can;
  const currentScreenId = options?.currentScreenId;

  const groups: ScreenVideoGroup[] = HELP_SCREEN_TAGS.filter(
    (s) => !s.permission || !can || can(s.permission),
  )
    .sort((a, b) => {
      if (currentScreenId) {
        if (a.id === currentScreenId) return -1;
        if (b.id === currentScreenId) return 1;
      }
      return a.order - b.order;
    })
    .map((screen) => ({
      screen,
      videos: HELP_VIDEOS.filter((v) => v.screenId === screen.id),
    }))
    .filter((g) => g.videos.length > 0);

  return groups;
}

export function searchHelpVideos(
  query: string,
  options?: { screenId?: string; can?: (perm: Permission) => boolean },
): ResolvedHelpVideo[] {
  const q = query.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const can = options?.can;
  const screenId = options?.screenId;

  const eligible = HELP_VIDEOS.filter((v) => {
    if (screenId && screenId !== "all" && v.screenId !== screenId) return false;
    if (v.screen.permission && can && !can(v.screen.permission)) return false;
    return true;
  });

  if (!tokens.length) return eligible;

  return eligible
    .map((v) => {
      const haystack = [
        v.title,
        v.subtitle,
        v.description,
        v.screen.heading,
        v.screen.title,
        v.screen.subtitle,
        v.primaryRoute,
        ...v.keywords,
        ...v.chapters.flatMap((c) => [c.title, c.summary]),
      ]
        .join(" ")
        .toLowerCase();

      if (!tokens.every((t) => haystack.includes(t))) return null;

      let score = 1;
      if (v.title.toLowerCase().includes(q)) score += 10;
      if (v.screen.title.toLowerCase().includes(q)) score += 6;
      if (v.keywords.some((k) => k.toLowerCase().includes(q))) score += 4;
      return { video: v, score };
    })
    .filter((x): x is { video: ResolvedHelpVideo; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.video);
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function parseVttTimestamp(raw: string): number {
  const parts = raw.trim().replace(",", ".").split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

export function parseWebVtt(vtt: string): WebVttCue[] {
  const normalized = vtt.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues: WebVttCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length || lines[0].startsWith("WEBVTT") || lines[0].startsWith("NOTE")) continue;

    const timingIdx = lines.findIndex((l) => l.includes("-->"));
    if (timingIdx < 0) continue;

    const [startRaw, endRawWithSettings] = lines[timingIdx].split("-->");
    const endRaw = (endRawWithSettings ?? "").trim().split(/\s+/)[0] ?? "";
    const text = lines
      .slice(timingIdx + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!text) continue;

    cues.push({
      index: cues.length,
      startSec: parseVttTimestamp(startRaw),
      endSec: parseVttTimestamp(endRaw),
      text,
    });
  }

  return cues;
}
