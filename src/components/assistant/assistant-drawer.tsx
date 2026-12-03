"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  LifeBuoy,
  Minimize2,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";
import { ReasoningTimeline } from "@/components/ai/reasoning-timeline";
import { HelpVideoEmbedCard } from "@/components/help/help-video-embed-card";
import { useHelpVideosSafe } from "@/components/help/help-videos-provider";
import { AssistantMarkdown, FormattedText, hasRichBlocks } from "./assistant-markdown";
import { DottedThinkingOrb, OrbStatusLabel } from "@/components/ui/ai-thinking-orb";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChatComposer, type ComposerMentionItem } from "@/components/ui/chat-composer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { splitSuggestions } from "@/lib/assistant/markdown-blocks";
import type { AssistantMessage, PendingActionCard } from "@/lib/assistant/types";
import { cn } from "@/lib/utils";
import { clampDrawerWidth, MAX_DRAWER_WIDTH, MIN_DRAWER_WIDTH, useAssistant } from "./assistant-provider";

const ORG_MENTIONS: ComposerMentionItem[] = [
  { handle: "docs", name: "Documentation", hint: "How-to guides & API specs" },
  { handle: "batches", name: "Batches & CVs", hint: "Upload CVs, create cohorts, invite" },
  { handle: "interviews", name: "Interviews", hint: "Templates & questions" },
  { handle: "sessions", name: "Sessions", hint: "Scores, transcripts & decisions" },
  { handle: "candidates", name: "Candidates", hint: "Profiles & links" },
  { handle: "round2", name: "Round 2 Panel", hint: "Live panel rounds & watchlist" },
  { handle: "ai_settings", name: "AI Setup & Usage", hint: "BYOK keys, failover & INR costs" },
];

const ADMIN_MENTIONS: ComposerMentionItem[] = [
  { handle: "errors", name: "Error Logs", hint: "Signatures & failure spikes" },
  { handle: "buckets", name: "Bug Triage", hint: "Clustered issues & GitHub triage" },
  { handle: "orgs", name: "Organizations", hint: "Plans, status & limits" },
  { handle: "docs", name: "Admin Runbooks", hint: "Ops, Loki logs & telemetry" },
];

function ConfirmationCardView({
  action,
  onApprove,
  onCancel,
  onNavigate,
}: {
  action: PendingActionCard;
  onApprove: () => Promise<void>;
  onCancel: () => Promise<void>;
  onNavigate: (path: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const done = action.status === "executed";
  const cancelled = action.status === "cancelled" || action.status === "expired";
  const resultUrl = typeof action.result?.url === "string" ? action.result.url : null;

  return (
    <div
      className={cn(
        "mt-2 rounded-2xl border p-3 text-xs",
        done
          ? "border-emerald-500/30 bg-emerald-500/5"
          : cancelled
            ? "border-border bg-muted/40 opacity-75"
            : action.severity === "destructive"
              ? "border-amber-500/40 bg-amber-500/5"
              : "border-primary/30 bg-primary/5",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          {done ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          ) : cancelled ? (
            <XCircle className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ShieldAlert className={cn("h-4 w-4", action.severity === "destructive" ? "text-amber-500" : "text-primary")} />
          )}
          <span>{action.title}</span>
        </div>
        <Badge variant="outline" className="text-[10px] capitalize">
          {action.status}
        </Badge>
      </div>
      <p className="mt-1 text-muted-foreground">{action.summary}</p>
      {action.previewItems.length > 0 ? (
        <ul className="mt-2 space-y-1 rounded-xl border border-border/60 bg-background/80 px-2.5 py-2 text-[11px]">
          {action.previewItems.map((item, i) => (
            <li key={i} className="truncate text-foreground/90">
              • {item}
            </li>
          ))}
        </ul>
      ) : null}

      {action.error ? <p className="mt-2 text-destructive">{action.error}</p> : null}

      {action.status === "pending" ? (
        <div className="mt-3 flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onApprove();
              } finally {
                setBusy(false);
              }
            }}
            className="h-7 gap-1 px-3 text-xs"
          >
            <Check className="h-3.5 w-3.5" />
            {busy ? "Running..." : "Approve & Run"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onCancel();
              } finally {
                setBusy(false);
              }
            }}
            className="h-7 px-2.5 text-xs text-muted-foreground"
          >
            Cancel
          </Button>
        </div>
      ) : null}

      {done && resultUrl ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onNavigate(resultUrl)}
          className="mt-2.5 h-7 gap-1 text-xs"
        >
          Open Result <ExternalLink className="h-3 w-3" />
        </Button>
      ) : null}
    </div>
  );
}

function useIsDesktop(breakpointPx = 768) {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${breakpointPx}px)`);
    setDesktop(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setDesktop(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [breakpointPx]);
  return desktop;
}

export function AssistantDrawer({ onSupportHandoff }: { onSupportHandoff?: (transcript: string) => void }) {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const {
    audience,
    open,
    setOpen,
    drawerWidth,
    setDrawerWidth,
    resetDrawerWidth,
    threads,
    activeThreadId,
    messages,
    budget,
    memories,
    models,
    selectedModelId,
    selectModel,
    streaming,
    streamingText,
    liveSteps,
    liveStatusLabel,
    orbState,
    orbStageIndex,
    attachments,
    uploadingFiles,
    pageContext,
    sendMessage,
    stopStreaming,
    selectThread,
    newThread,
    deleteThread,
    compactThread,
    approveAction,
    cancelAction,
    uploadFiles,
    removeAttachment,
    submitFeedback,
    saveMemory,
    deleteMemory,
    buildSupportTranscript,
  } = useAssistant();
  const helpVideos = useHelpVideosSafe();

  const [draggingFiles, setDraggingFiles] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [mountedBody, setMountedBody] = useState(open);
  const [newMemo, setNewMemo] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const widthPillRef = useRef<HTMLSpanElement>(null);
  const liveWidthRef = useRef(drawerWidth);

  if (!resizing) {
    liveWidthRef.current = drawerWidth;
  }

  useEffect(() => {
    if (open) {
      setMountedBody(true);
      return;
    }
    const timer = window.setTimeout(() => setMountedBody(false), 210);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, streaming, streamingText, liveSteps]);

  const startResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!open || !isDesktop) return;
      e.preventDefault();
      const asideEl = asideRef.current;
      const startX = e.clientX;
      const startW = asideEl?.getBoundingClientRect().width || drawerWidth;
      let latestW = clampDrawerWidth(startW, window.innerWidth);
      liveWidthRef.current = latestW;

      setResizing(true);
      if (asideEl) asideEl.style.transition = "none";
      if (widthPillRef.current) widthPillRef.current.textContent = `${latestW}px`;
      const prevSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      document.body.style.userSelect = "none";
      document.body.style.cursor = "col-resize";

      const onMove = (ev: PointerEvent) => {
        latestW = clampDrawerWidth(startW + (startX - ev.clientX), window.innerWidth);
        liveWidthRef.current = latestW;
        if (asideRef.current) asideRef.current.style.width = `${latestW}px`;
        if (widthPillRef.current) widthPillRef.current.textContent = `${latestW}px`;
      };

      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.body.style.userSelect = prevSelect;
        document.body.style.cursor = prevCursor;
        if (asideRef.current) asideRef.current.style.transition = "";
        setResizing(false);
        setDrawerWidth(latestW);
        window.dispatchEvent(new Event("resize"));
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [drawerWidth, isDesktop, open, setDrawerWidth],
  );

  const navigate = (href: string) => {
    if (!isDesktop) setOpen(false);
    router.push(href);
  };

  const quickPrompts =
    audience === "admin"
      ? [
          "Summarize open platform error spikes this week",
          "Show bug triage clusters and pending issues",
          "Check platform overview and suspended orgs",
        ]
      : [
          "Check my workspace onboarding & BYOK AI setup",
          "Summarize recent candidate sessions & scores",
          "How do inbound webhooks and bulk CV batches work?",
        ];

  const mentions = audience === "admin" ? ADMIN_MENTIONS : ORG_MENTIONS;

  const lastMessage = messages[messages.length - 1];
  const followUps =
    streaming || !lastMessage || lastMessage.role !== "assistant" || lastMessage.id.startsWith("stopped-")
      ? []
      : lastMessage.id.startsWith("err-")
        ? ["Continue"]
        : splitSuggestions(lastMessage.content).suggestions;
  const followUpKey = lastMessage?.id ?? "none";

  const composerAttachments = attachments.map((a) => ({
    id: a.id,
    name: a.name,
    sizeBytes: a.sizeBytes,
    subtitle: a.parsedProfile?.name || undefined,
  }));

  const panelInner = (
    <div className="relative flex h-full w-full min-w-[340px] flex-col">
      {/* Header: Dotted Thinking Orb + Live Status + Thread/Context/Memo + Close */}
      <div className="border-b border-border/70 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <DottedThinkingOrb state={orbState} size={38} stageIndex={orbStageIndex} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">ResilienceSoft Interview AI</h2>
                <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                  {audience === "admin" ? "Admin Ops" : "Co-pilot"}
                </Badge>
              </div>
              <OrbStatusLabel label={liveStatusLabel} state={orbState} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* Thread switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title="Conversations">
                  <History className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="z-[10006] w-64">
                <DropdownMenuItem onClick={newThread} className="gap-2 font-medium">
                  <Plus className="h-3.5 w-3.5" /> New conversation
                </DropdownMenuItem>
                {threads.length > 0 ? <DropdownMenuSeparator /> : null}
                {threads.slice(0, 8).map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    className="flex items-center justify-between gap-2"
                    onClick={() => void selectThread(t.id)}
                  >
                    <span className={cn("truncate text-xs", t.id === activeThreadId && "font-semibold text-primary")}>
                      {t.title}
                    </span>
                    <button
                      type="button"
                      aria-label="Delete thread"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteThread(t.id);
                      }}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Memo manager */}
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" title="Workspace Memo">
                  <Brain className="h-3.5 w-3.5 text-primary" />
                  <span className="hidden sm:inline">Memo</span>
                  {memories.length > 0 ? (
                    <span className="rounded-full bg-primary/10 px-1.5 text-[10px] text-primary">
                      {memories.length}
                    </span>
                  ) : null}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="z-[10006] w-80 space-y-2.5 p-3">
                <div>
                  <p className="text-xs font-semibold">Workspace & User Memo</p>
                  <p className="text-[11px] text-muted-foreground">
                    Persistent facts always kept in prompt context without vector lag.
                  </p>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newMemo.trim()) return;
                    void saveMemory(newMemo.trim());
                    setNewMemo("");
                  }}
                  className="flex gap-1.5"
                >
                  <Input
                    value={newMemo}
                    onChange={(e) => setNewMemo(e.target.value)}
                    placeholder="Add memo (e.g. Prefer Hindi+English)"
                    className="h-8 text-xs"
                  />
                  <Button type="submit" size="sm" className="h-8 px-2.5 text-xs">
                    Save
                  </Button>
                </form>
                <div className="max-h-44 space-y-1.5 overflow-y-auto">
                  {memories.length === 0 ? (
                    <p className="py-2 text-center text-[11px] text-muted-foreground">No saved memo facts yet.</p>
                  ) : (
                    memories.map((m) => (
                      <div key={m.id} className="flex items-start justify-between gap-2 rounded-lg border p-2 text-[11px]">
                        <div className="min-w-0">
                          <span className="font-medium uppercase text-muted-foreground">{m.scope}: </span>
                          <span>{m.fact}</span>
                        </div>
                        <button
                          type="button"
                          aria-label="Delete memo"
                          onClick={() => void deleteMemory(m.id)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </PopoverContent>
            </Popover>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setOpen(false)}
              className="h-8 w-8 text-muted-foreground hover:text-foreground"
              aria-label="Close AI Assistant"
              title="Close AI Assistant (Ctrl+/)"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Context bar: Route context + Token budget + Compact / Reset */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="truncate font-mono text-[10px]">
            {pageContext.pathname}
            {pageContext.interviewId ? ` · interview` : ""}
            {pageContext.batchId ? ` · batch` : ""}
            {pageContext.sessionId ? ` · session` : ""}
          </span>
          <div className="flex items-center gap-1.5">
            {budget ? (
              <span
                className={cn(
                  "rounded-full border px-1.5 py-0.5 tabular-nums text-[10px]",
                  budget.percentUsed >= 65
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                    : "border-border bg-muted/40",
                )}
                title={`${budget.activeTokens.toLocaleString()} / ${budget.maxTokens.toLocaleString()} tokens active (${budget.compactedMessages} compacted)`}
              >
                {budget.percentUsed}% ctx
              </span>
            ) : null}
            {activeThreadId ? (
              <>
                <button
                  type="button"
                  onClick={() => void compactThread(false)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground"
                  title="Summarize older turns to free context space"
                >
                  <Minimize2 className="h-3 w-3" /> Compact
                </button>
                <button
                  type="button"
                  onClick={() => void compactThread(true)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted hover:text-foreground"
                  title="Reset prompt context"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* Drag-drop CV banner */}
      {draggingFiles ? (
        <div className="pointer-events-none absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-background/90 backdrop-blur-sm">
          <UploadCloud className="h-10 w-10 text-primary" />
          <p className="text-sm font-medium">Drop CVs or PDFs to analyze or create a batch</p>
        </div>
      ) : null}

      {/* Scrollable Message Thread */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3 code-scrollbar">
        {messages.length === 0 && !streaming ? (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <DottedThinkingOrb state="idle" size={76} className="mb-3" />
            <p className="text-sm font-semibold text-foreground">
              {audience === "admin" ? "Platform Ops Co-pilot" : "How can I help in ResilienceSoft Interview AI?"}
            </p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Ask docs & API questions, drop CV PDFs to build a hiring batch, switch Groq/Gemini/ChatGPT live, or inspect errors.
            </p>
            <div className="mt-4 flex w-full flex-col gap-1.5">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void sendMessage(p)}
                  className="flex items-center justify-between rounded-xl border border-border/70 bg-card/60 px-3 py-2 text-left text-xs transition-colors hover:bg-muted"
                >
                  <span className="truncate">{p}</span>
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <AnimatePresence initial={false}>
          {messages.map((m: AssistantMessage) => (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className={cn("flex flex-col", m.role === "user" ? "items-end" : "items-start", m.isCompacted && "opacity-55")}
            >
              {m.attachments && m.attachments.length > 0 ? (
                <div className="mb-1 flex flex-wrap justify-end gap-1">
                  {m.attachments.map((a) => (
                    <span
                      key={a.id}
                      className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                    >
                      <FileText className="h-3 w-3 text-rose-500" />
                      {a.parsedProfile?.name ? `${a.parsedProfile.name} (${a.name})` : a.name}
                    </span>
                  ))}
                </div>
              ) : null}

              {m.role === "assistant" && m.steps?.length ? (
                <div className="mb-1.5 w-full max-w-[95%]">
                  <ReasoningTimeline
                    steps={m.steps}
                    traceUrl={m.traceUrl}
                    title="Agent progress"
                    icon={<DottedThinkingOrb state={m.steps.some((s) => s.status === "error") ? "error" : "idle"} size={20} />}
                    collapsible
                    defaultOpen={false}
                  />
                </div>
              ) : null}

              {(() => {
                const body = m.role === "assistant" ? splitSuggestions(m.content).body : m.content;
                if (!body) return null;
                return (
                  <div
                    className={cn(
                      "rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed",
                      m.role === "user"
                        ? "max-w-[90%] rounded-br-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : cn(
                            "rounded-bl-md bg-zinc-100 text-zinc-800 dark:bg-zinc-800/90 dark:text-zinc-100",
                            hasRichBlocks(body) ? "w-full max-w-[98%]" : "max-w-[90%]",
                          ),
                    )}
                  >
                    {m.role === "assistant" ? (
                      <AssistantMarkdown text={body} onNavigate={navigate} />
                    ) : (
                      <FormattedText text={body} role="user" onNavigate={navigate} />
                    )}
                  </div>
                );
              })()}

              {m.citations && m.citations.length > 0 ? (
                <>
                  {(() => {
                    const videoCitation = m.citations.find((c) => c.source === "help_video");
                    const slug = videoCitation?.id.startsWith("video:")
                      ? videoCitation.id.slice("video:".length)
                      : null;
                    const alreadyEmbedded = slug ? m.content.includes("```help-video") && m.content.includes(slug) : false;
                    return slug && !alreadyEmbedded ? (
                      <div className="mt-1.5 w-full max-w-[95%]">
                        <HelpVideoEmbedCard slug={slug} onNavigate={navigate} />
                      </div>
                    ) : null;
                  })()}
                  <div className="mt-1.5 flex max-w-[92%] flex-wrap gap-1">
                    {m.citations.slice(0, 4).map((c) => {
                      const isVideo = c.source === "help_video";
                      const videoSlug = isVideo && c.id.startsWith("video:") ? c.id.slice("video:".length) : null;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            if (videoSlug && helpVideos) {
                              helpVideos.openDrawer({ slug: videoSlug });
                            } else {
                              navigate(c.url);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-card px-2 py-0.5 text-[10px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
                        >
                          {isVideo ? (
                            <Play className="h-2.5 w-2.5 fill-current text-amber-500" />
                          ) : (
                            <BookOpen className="h-2.5 w-2.5 text-primary" />
                          )}
                          <span className="max-w-[160px] truncate">{c.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}

              {m.pendingAction ? (
                <div className="w-full max-w-[95%]">
                  <ConfirmationCardView
                    action={m.pendingAction}
                    onApprove={() => approveAction(m.pendingAction!.actionId)}
                    onCancel={() => cancelAction(m.pendingAction!.actionId)}
                    onNavigate={navigate}
                  />
                </div>
              ) : null}

              {m.role === "assistant" && !m.id.startsWith("err-") ? (
                <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-muted-foreground">
                  {m.modelUsed ? <span>{m.modelUsed}</span> : null}
                  {activeThreadId && !m.id.startsWith("stopped-") ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Helpful response"
                        onClick={() => void submitFeedback(m.id, 1)}
                        className={cn(
                          "rounded p-0.5 hover:text-foreground",
                          m.feedbackRating === 1 && "text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        <ThumbsUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Unhelpful response"
                        onClick={() => void submitFeedback(m.id, -1)}
                        className={cn(
                          "rounded p-0.5 hover:text-foreground",
                          m.feedbackRating === -1 && "text-destructive",
                        )}
                      >
                        <ThumbsDown className="h-3 w-3" />
                      </button>
                    </div>
                  ) : null}
                  {onSupportHandoff ? (
                    <button
                      type="button"
                      onClick={() => {
                        const txt = buildSupportTranscript();
                        onSupportHandoff(txt);
                        setOpen(false);
                      }}
                      className="inline-flex items-center gap-0.5 hover:text-foreground"
                    >
                      <LifeBuoy className="h-3 w-3" /> Support
                    </button>
                  ) : null}
                </div>
              ) : null}
            </motion.div>
          ))}
        </AnimatePresence>

        {/* Live Streaming Turn (ReasoningTimeline + Token Stream) */}
        {streaming ? (
          <div className="space-y-2">
            {liveSteps.length > 0 ? (
              <ReasoningTimeline
                steps={liveSteps}
                title="Working on your request"
                icon={<DottedThinkingOrb state={orbState} size={22} stageIndex={orbStageIndex} />}
                defaultOpen
              />
            ) : null}
            {streamingText ? (
              <div
                className={cn(
                  "rounded-2xl rounded-bl-md bg-zinc-100 px-3.5 py-2.5 text-[13px] leading-relaxed text-zinc-800 dark:bg-zinc-800/90 dark:text-zinc-100",
                  hasRichBlocks(streamingText) ? "w-full max-w-[98%]" : "max-w-[90%]",
                )}
              >
                <AssistantMarkdown text={splitSuggestions(streamingText).body} onNavigate={navigate} animate />
              </div>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-2xl rounded-bl-md bg-zinc-100 px-3 py-2.5 dark:bg-zinc-800"
                aria-label="Assistant is thinking"
              >
                {[0, 1, 2].map((i) => (
                  <motion.span
                    key={i}
                    className="h-1.5 w-1.5 rounded-full bg-zinc-400 dark:bg-zinc-500"
                    animate={{ y: [0, -3, 0], opacity: [0.5, 1, 0.5] }}
                    transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15, ease: "easeInOut" }}
                  />
                ))}
              </span>
            )}
          </div>
        ) : null}
      </div>

      {/* Docked ChatComposer */}
      <div className="border-t border-border/70 bg-card/70 p-3">
        <AnimatePresence initial={false}>
          {followUps.length > 0 ? (
            <motion.div
              key={followUpKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.18 }}
              className="code-scrollbar -mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1"
              role="group"
              aria-label="Suggested next steps"
            >
              {followUps.map((s) => (
                <button
                  key={s}
                  type="button"
                  title={s}
                  onClick={() => void sendMessage(s)}
                  className={cn(
                    badgeVariants({ variant: "outline" }),
                    "shrink-0 gap-1 bg-background px-2.5 py-1 text-[11px] font-medium text-foreground/80 transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-foreground",
                  )}
                >
                  <Sparkles className="h-3 w-3 text-primary" />
                  <span className="max-w-[200px] truncate">{s}</span>
                </button>
              ))}
            </motion.div>
          ) : null}
        </AnimatePresence>
        <ChatComposer
          attachments={composerAttachments}
          onRemoveAttachment={removeAttachment}
          onAttachFiles={(files) => void uploadFiles(files, "cv")}
          uploadingFiles={uploadingFiles}
          mentions={mentions}
          models={models}
          selectedModelId={selectedModelId}
          onSelectModel={(m) => void selectModel(m)}
          sending={streaming}
          onStop={stopStreaming}
          onSend={(t) => void sendMessage(t)}
        />
      </div>
    </div>
  );

  // Dragging selected text also fires drag events; only react to real file drags.
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDraggingFiles(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
      setDraggingFiles(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDraggingFiles(false);
      const dropped = Array.from(e.dataTransfer.files ?? []);
      if (dropped.length) void uploadFiles(dropped, "cv");
    },
  };

  return (
    <>
      {isDesktop ? (
        <aside
          ref={asideRef}
          aria-label="ResilienceSoft Interview AI Assistant Sidecar"
          aria-hidden={!open}
          style={{ width: open ? `${resizing ? liveWidthRef.current : drawerWidth}px` : "0px" }}
          className={cn(
            "sticky top-0 z-20 hidden h-[100dvh] shrink-0 overflow-hidden bg-background/95 backdrop-blur-md md:flex",
            open ? "border-l border-border/80 shadow-[-8px_0_24px_rgba(0,0,0,0.06)] dark:shadow-[-12px_0_32px_rgba(0,0,0,0.35)]" : "pointer-events-none border-l-0",
            resizing ? "border-l-primary/70 transition-none" : "transition-[width] duration-200 ease-out",
          )}
          {...dropHandlers}
        >
          {open ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to resize AI sidecar"
              aria-valuemin={MIN_DRAWER_WIDTH}
              aria-valuemax={MAX_DRAWER_WIDTH}
              aria-valuenow={drawerWidth}
              tabIndex={0}
              title="Drag to resize · Double-click to reset"
              onPointerDown={startResize}
              onDoubleClick={() => resetDrawerWidth()}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  setDrawerWidth(drawerWidth + 24);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  setDrawerWidth(drawerWidth - 24);
                } else if (e.key === "Home") {
                  e.preventDefault();
                  resetDrawerWidth();
                }
              }}
              className="group/resizer absolute inset-y-0 left-0 z-30 flex w-2.5 cursor-col-resize select-none touch-none items-center justify-center focus:outline-none"
            >
              <span
                className={cn(
                  "h-12 w-1 rounded-full transition-colors",
                  resizing ? "bg-primary" : "bg-border/80 group-hover/resizer:bg-primary/70 group-focus-visible/resizer:bg-primary",
                )}
              />
              <span
                ref={widthPillRef}
                className={cn(
                  "pointer-events-none absolute left-3.5 top-3 rounded-md border border-border bg-popover px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground shadow-sm transition-opacity",
                  resizing ? "opacity-100" : "opacity-0",
                )}
              >
                {drawerWidth}px
              </span>
            </div>
          ) : null}

          {mountedBody ? panelInner : null}
        </aside>
      ) : (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="right"
            {...dropHandlers}
            className="z-[10005] flex w-full flex-col gap-0 p-0 sm:max-w-[490px] [&>button]:hidden"
          >
            <SheetTitle className="sr-only">ResilienceSoft Interview AI</SheetTitle>
            <SheetDescription className="sr-only">
              Context-aware AI co-pilot supporting multi-provider BYOK switching, RAG docs, CV uploads, and RBAC actions.
            </SheetDescription>
            {panelInner}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
