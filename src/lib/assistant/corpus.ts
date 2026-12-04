import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as React from "react";
import { listOperations } from "@/lib/api-docs";
import { HELP_VIDEOS, parseWebVtt } from "@/content/help-videos";
import { readHelpVideoCaptionsText } from "@/lib/help-videos-storage";
import { buildOpenApiSpec } from "@/server/public-api/openapi";
import type { KbDocInput } from "./store";

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 24);
}

function reactNodeToText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(reactNodeToText).join(" ");
  if (React.isValidElement(node)) {
    const props = (node.props ?? {}) as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof props.title === "string") parts.push(props.title);
    if (typeof props.description === "string") parts.push(props.description);
    if (typeof props.alt === "string") parts.push(props.alt);
    if (props.children != null) {
      React.Children.forEach(props.children as React.ReactNode, (child) => {
        const txt = reactNodeToText(child);
        if (txt) parts.push(txt);
      });
    }
    return parts.join(" ");
  }
  return "";
}

function loadInAppDocs(): KbDocInput[] {
  const out: KbDocInput[] = [];
  try {
    (globalThis as Record<string, unknown>).React ??= React;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const docs = require("@/content/docs") as {
      categories: Array<{ slug: string; title: string; audience: string }>;
      getCategoryArticles: (slug: string) => Array<{
        slug: string;
        categorySlug: string;
        title: string;
        description: string;
        audience: string;
        content: () => React.ReactNode;
      }>;
    };

    for (const cat of docs.categories) {
      for (const article of docs.getCategoryArticles(cat.slug)) {
        const rawBody = reactNodeToText(article.content()).replace(/\s+/g, " ").trim();
        const content = `${article.title}. ${article.description}. Category: ${cat.title}. ${rawBody}`;
        const audience = article.audience === "interviewees" ? "both" : "both";
        out.push({
          id: `doc:${article.categorySlug}:${article.slug}`,
          scope: "global",
          audience,
          source: "docs",
          title: article.title,
          url: `/docs/${article.categorySlug}/${article.slug}`,
          content,
          contentHash: sha256(content),
        });
      }
    }
    return out;
  } catch {
    // Fallback: parse plain text out of src/content/docs/*.tsx if JSX evaluation fails in an isolated bundle.
    const docsDir = path.join(process.cwd(), "src/content/docs");
    for (const file of readdirSync(docsDir)) {
      if (!file.endsWith(".tsx")) continue;
      const slug = file.replace(/\.tsx$/, "");
      const src = readFileSync(path.join(docsDir, file), "utf8")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      out.push({
        id: `doc:file:${slug}`,
        scope: "global",
        audience: "both",
        source: "docs",
        title: `Docs: ${slug}`,
        url: `/docs/${slug}`,
        content: src.slice(0, 12_000),
        contentHash: sha256(src),
      });
    }
    return out;
  }
}

function loadApiDocs(): KbDocInput[] {
  const out: KbDocInput[] = [];
  try {
    const spec = buildOpenApiSpec("https://resiliencesoft-interview-ai.local");
    for (const op of listOperations(spec)) {
      const paramsText = op.params.map((p) => `${p.name} (${p.in})`).join(", ");
      const content = [
        `${op.method} ${op.path} — ${op.summary}`,
        op.description,
        op.scope ? `Required API Scope: ${op.scope}` : "",
        op.mcpTool ? `MCP Tool Name: ${op.mcpTool}` : "",
        paramsText ? `Parameters: ${paramsText}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      out.push({
        id: `api:${op.id}`,
        scope: "global",
        audience: "both",
        source: "api",
        title: `${op.method} ${op.path}`,
        url: `/developers#open=${encodeURIComponent(op.id)}`,
        content,
        contentHash: sha256(content),
      });
    }
  } catch {
    // OpenAPI generation is best-effort for KB indexing
  }
  return out;
}

const CURATED_PLAYBOOKS: Omit<KbDocInput, "contentHash">[] = [
  {
    id: "guide:org:byok-ai-studio",
    scope: "global",
    audience: "org",
    source: "docs",
    title: "Configure BYOK AI Keys & Failover Studio",
    url: "/settings/ai",
    content:
      "Organizations bring their own keys (BYOK) across OpenAI, Gemini, Groq, Anthropic, NVIDIA, and Custom OpenAI-compatible endpoints under Settings -> AI Settings (/settings/ai). " +
      "Up to 5 keys per provider can be ordered and marked free or paid. In AI Studio (/settings/ai/studio), assign ordered provider+model failover chains per workload task (screening, standard, heavy, generate, resume, report, voice, round2). Usage & INR costs appear in /settings/ai/usage.",
  },
  {
    id: "guide:org:rbac-permissions",
    scope: "global",
    audience: "org",
    source: "docs",
    title: "Organization Roles, 22-Permission Presets & Project Access",
    url: "/settings/access",
    content:
      "Members have roles OWNER, ADMIN, MEMBER, or VIEWER plus optional presets (such as BATCH_OPERATOR) and per-member permission grants/revokes managed by the org owner under /settings/access. Key permissions include interviews.create, interviews.edit, batches.manage, candidates.manage, sessions.view, decisions.manage, round2.manage, ai_keys.manage, and settings.manage. Projects with project_members rows restrict visibility to listed members.",
  },
  {
    id: "guide:org:cv-batches-invites",
    scope: "global",
    audience: "org",
    source: "docs",
    title: "Creating Batches, Uploading CVs & Candidate Invites",
    url: "/batches",
    content:
      "Batches organize bulk hiring cohorts linked to an interview template under a project. Upload PDF/DOCX CVs to parse candidate names, emails, phones, experience, skills, and tailored questions automatically, then send Email (Resend/Brevo) or WhatsApp (ResilioHub) invites and enable automatic left-interview follow-ups.",
  },
  {
    id: "guide:org:round-two-live",
    scope: "global",
    audience: "org",
    source: "docs",
    title: "Round 2 Panel Interviews & Live AI Copilot",
    url: "/round-two",
    content:
      "Round 2 runs live multi-participant LiveKit video interviews with panelist notes, live rubric scoring, Excalidraw whiteboard, code tasks, and real-time transcript + Copilot suggestions. Hosts must admit candidates, and automatic post-round recording joins and transcript refinement run when the round ends.",
  },
  {
    id: "admin:runbook:error-logs-loki",
    scope: "global",
    audience: "admin",
    source: "runbook",
    title: "Admin Error Logs, Signatures & Loki Server Logs",
    url: "/admin/error-logs",
    content:
      "Platform administrators diagnose failing sessions and backend anomalies via /admin/error-logs (grouped by error_log_groups signatures: open, acknowledged, resolved), /admin/server-logs (Loki proxy stream), and /admin/server-health (hostHealth telemetry, /proc metrics, container latency). Use admin tools to summarize error spikes before changing group status.",
  },
  {
    id: "admin:runbook:bug-triage-buckets",
    scope: "global",
    audience: "admin",
    source: "runbook",
    title: "Admin AI Bug Triage & GitHub Issue Clustering",
    url: "/admin/ai",
    content:
      "The background bug triage cron clusters session errors from triage_events into bug_buckets and opens/updates GitHub issues using platform_ai_providers (superadmin keys). Configure thresholds, windowDays, and platform keys under /admin/ai.",
  },
  {
    id: "admin:runbook:org-lifecycle-flags",
    scope: "global",
    audience: "admin",
    source: "runbook",
    title: "Platform Organization Plans, Limits & Feature Flags",
    url: "/admin/organizations",
    content:
      "Superadmins inspect organizations, suspend or restore workspaces, adjust project/interview/storage quotas, and override feature flags under /admin/organizations/[id]. All admin actions write entries to platform_audit_logs.",
  },
];

async function loadHelpVideoDocs(): Promise<KbDocInput[]> {
  const out: KbDocInput[] = [];
  for (const video of HELP_VIDEOS) {
    const rawVtt = await readHelpVideoCaptionsText(video.slug);
    const transcript = rawVtt
      ? parseWebVtt(rawVtt)
          .map((c) => c.text)
          .join(" ")
      : "";
    const chapterText = video.chapters.map((c) => `${c.title}: ${c.summary}`).join(" | ");
    const content = [
      `Help Walkthrough Video: ${video.title}`,
      `Video Slug: ${video.slug}`,
      `Screen: ${video.screen.title} (${video.primaryRoute})`,
      `Summary: ${video.subtitle}. ${video.description}`,
      `Keywords: ${video.keywords.join(", ")}`,
      chapterText ? `Steps: ${chapterText}` : "",
      transcript ? `Transcript: ${transcript}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    out.push({
      id: `video:${video.slug}`,
      scope: "global",
      audience: "both",
      source: "help_video",
      title: `Video: ${video.title}`,
      url: `/help?video=${encodeURIComponent(video.slug)}`,
      content,
      contentHash: sha256(content),
    });
  }
  return out;
}

export async function buildKnowledgeCorpus(): Promise<KbDocInput[]> {
  const docs = loadInAppDocs();
  const api = loadApiDocs();
  const videos = await loadHelpVideoDocs();
  const playbooks: KbDocInput[] = CURATED_PLAYBOOKS.map((p) => ({
    ...p,
    contentHash: sha256(p.content),
  }));
  return [...docs, ...api, ...videos, ...playbooks];
}
