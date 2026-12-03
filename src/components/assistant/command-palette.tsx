"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Building2,
  FileText,
  FolderKanban,
  Gauge,
  KeyRound,
  Layers,
  Lightbulb,
  MessageSquare,
  Play,
  Plug,
  Settings,
  Sparkles,
  Users,
  Video,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { useHelpVideosSafe } from "@/components/help/help-videos-provider";
import { formatDuration, HELP_VIDEOS } from "@/content/help-videos";
import { useAssistant } from "./assistant-provider";

const ORG_ROUTES = [
  { label: "Dashboard", href: "/dashboard", icon: Gauge },
  { label: "Interviews", href: "/interviews", icon: MessageSquare, perm: "interviews.view" as const },
  { label: "Create AI Interview", href: "/interviews/new?tab=ai", icon: PlusIconWrap, perm: "interviews.create" as const },
  { label: "Batches & CV Imports", href: "/batches", icon: Layers, perm: "batches.view" as const },
  { label: "Sessions & Reports", href: "/sessions", icon: Users, perm: "sessions.view" as const },
  { label: "Round 2 Panel Interviews", href: "/round-two", icon: Video, perm: "sessions.view" as const },
  { label: "Question Bank", href: "/questions", icon: FileText, perm: "interviews.view" as const },
  { label: "AI Providers & Keys", href: "/settings/ai", icon: Bot, perm: "ai_keys.manage" as const },
  { label: "AI Studio & Cost Routing", href: "/settings/ai/studio", icon: BarChart3, perm: "ai_keys.manage" as const },
  { label: "Integrations & Webhooks", href: "/integrations", icon: Plug, perm: "settings.manage" as const },
  { label: "API Keys & Developers", href: "/developers", icon: KeyRound, perm: "settings.manage" as const },
  { label: "Access & Role Permissions", href: "/settings/access", icon: Settings, perm: "members.manage" as const },
  { label: "Help Videos", href: "/help", icon: Lightbulb },
  { label: "Documentation", href: "/docs", icon: FileText },
];

const ADMIN_ROUTES = [
  { label: "Admin Overview", href: "/admin", icon: Gauge },
  { label: "Organizations", href: "/admin/organizations", icon: Building2 },
  { label: "People", href: "/admin/people", icon: Users },
  { label: "AI Bug Triage", href: "/admin/ai", icon: Sparkles },
  { label: "Error Logs", href: "/admin/error-logs", icon: AlertTriangle },
  { label: "Server Health", href: "/admin/server-health", icon: Activity },
  { label: "Server Logs (Loki)", href: "/admin/server-logs", icon: FileText },
  { label: "Audit Activity", href: "/admin/activity", icon: FolderKanban },
];

function PlusIconWrap(props: { className?: string }) {
  return <Sparkles className={props.className} />;
}

export function AssistantCommandPalette() {
  const router = useRouter();
  const { audience, commandOpen, setCommandOpen, openWithPrompt } = useAssistant();
  const helpVideos = useHelpVideosSafe();
  const { can } = useOrgPermissions();
  const [query, setQuery] = useState("");

  const go = (href: string) => {
    setCommandOpen(false);
    setQuery("");
    router.push(href);
  };

  const openHelpVideo = (slug: string) => {
    setCommandOpen(false);
    setQuery("");
    if (helpVideos) {
      helpVideos.openDrawer({ slug });
    } else {
      router.push(`/help?video=${encodeURIComponent(slug)}`);
    }
  };

  const visibleHelpVideos =
    audience === "admin"
      ? HELP_VIDEOS
      : HELP_VIDEOS.filter((v) => !v.screen.permission || can(v.screen.permission));

  const askAi = (prompt: string) => {
    setCommandOpen(false);
    setQuery("");
    openWithPrompt(prompt);
  };

  const navItems =
    audience === "admin"
      ? ADMIN_ROUTES
      : ORG_ROUTES.filter((item) => !item.perm || can(item.perm));

  const aiQuickActions =
    audience === "admin"
      ? [
          { label: "Summarize open platform error spikes", prompt: "Summarize the top open error log groups from the last 7 days." },
          { label: "Inspect AI bug triage buckets", prompt: "Show recent AI bug triage clusters and pending GitHub issues." },
          { label: "List organizations & status", prompt: "List platform organizations and any suspended workspaces." },
        ]
      : [
          { label: "Check workspace onboarding & AI setup", prompt: "Inspect my workspace setup and tell me if anything is missing." },
          { label: "Diagnose BYOK keys & routing", prompt: "Diagnose my configured Groq, Gemini, OpenAI, and Anthropic keys." },
          { label: "Summarize recent interview sessions", prompt: "Summarize recent candidate sessions and scores in my active project." },
          { label: "Create a batch from CVs", prompt: "I want to create a new hiring batch from CV files. Show me what info you need." },
        ];

  return (
    <CommandDialog
      open={commandOpen}
      onOpenChange={(v) => {
        setCommandOpen(v);
        if (!v) setQuery("");
      }}
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={audience === "admin" ? "Search admin views, help videos, or ask ResilienceSoft Interview AI..." : "Search pages, help videos, docs, or ask ResilienceSoft Interview AI..."}
      />
      <CommandList>
        <CommandEmpty>
          <button
            type="button"
            onClick={() => askAi(query || "Help me with this page")}
            className="mx-auto flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium text-primary hover:bg-muted"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AI Assistant: &ldquo;{query}&rdquo;
          </button>
        </CommandEmpty>

        {query.trim() ? (
          <CommandGroup heading="Ask AI Assistant">
            <CommandItem onSelect={() => askAi(query.trim())}>
              <Sparkles className="mr-2 h-4 w-4 text-primary" />
              <span>Ask AI: &ldquo;{query.trim()}&rdquo;</span>
              <CommandShortcut>Ctrl+/</CommandShortcut>
            </CommandItem>
          </CommandGroup>
        ) : null}

        <CommandGroup heading="AI Co-pilot Workflows">
          {aiQuickActions.map((a) => (
            <CommandItem key={a.label} onSelect={() => askAi(a.prompt)}>
              <Sparkles className="mr-2 h-4 w-4 text-primary" />
              <span>{a.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Help Videos">
          {visibleHelpVideos.map((video) => (
            <CommandItem
              key={video.slug}
              value={`help video ${video.title} ${video.subtitle} ${video.screen.title} ${video.keywords.join(" ")}`}
              onSelect={() => openHelpVideo(video.slug)}
            >
              <Play className="mr-2 h-4 w-4 shrink-0 text-amber-500" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium">{video.title}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {video.screen.title} · {video.subtitle}
                </div>
              </div>
              <CommandShortcut>{formatDuration(video.durationSec)}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Navigate">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <CommandItem key={item.href} onSelect={() => go(item.href)}>
                <Icon className="mr-2 h-4 w-4 text-muted-foreground" />
                <span>{item.label}</span>
                <CommandShortcut>{item.href.split("?")[0]}</CommandShortcut>
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
