"use client";

import { useOrg } from "@/components/org-provider";
import { useProject } from "@/components/project-provider";
import { useToast } from "@/hooks/use-toast";
import type { ReasoningStep } from "@/lib/ai/graph/types";
import type {
  AiProviderId,
  AssistantAttachment,
  AssistantAudience,
  AssistantMemoryItem,
  AssistantMessage,
  AssistantPageContext,
  AssistantSseEvent,
  AssistantThread,
  AvailableModelOption,
  ContextBudgetStatus,
} from "@/lib/assistant/types";
import type { OrbVisualState } from "@/components/ui/ai-thinking-orb";
import { pickDefaultFreeModel } from "@/lib/assistant/default-model";
import type { ComposerModelItem } from "@/components/ui/chat-composer";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

export function extractRouteEntities(pathname: string, search = ""): Partial<AssistantPageContext> {
  const out: Partial<AssistantPageContext> = {};
  const mIv = /^\/interviews\/([0-9a-f-]{20,})/i.exec(pathname);
  if (mIv) out.interviewId = mIv[1];
  const mBatch = /^\/batches\/([0-9a-f-]{20,})/i.exec(pathname);
  if (mBatch) out.batchId = mBatch[1];
  const mR2 = /^\/round-two\/([0-9a-f-]{20,})/i.exec(pathname);
  if (mR2) out.roundTwoId = mR2[1];
  const mAdminOrg = /^\/admin\/organizations\/([0-9a-f-]{20,})/i.exec(pathname);
  if (mAdminOrg) out.adminOrgId = mAdminOrg[1];

  if (search) {
    const qs = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
    const sess = qs.get("session");
    if (sess) out.sessionId = sess;
  }
  return out;
}

function modelLevelFor(provider: string, model: string): 1 | 2 | 3 {
  const m = model.toLowerCase();
  if (provider === "groq" || m.includes("mini") || m.includes("flash") || m.includes("haiku") || m.includes("8b")) {
    return 1;
  }
  if (m.includes("pro") || m.includes("sonnet") || m.includes("opus") || m.includes("gpt-5") || m.includes("o1") || m.includes("o3")) {
    return 3;
  }
  return 2;
}

export const DEFAULT_DRAWER_WIDTH = 440;
export const MIN_DRAWER_WIDTH = 360;
export const MAX_DRAWER_WIDTH = 760;
const DRAWER_WIDTH_STORAGE_KEY = "resiliencesoft-interview-ai.ai.drawerWidth";

export function clampDrawerWidth(width: number, viewportWidth = 1440): number {
  const maxByViewport = Math.max(
    MIN_DRAWER_WIDTH + 20,
    Math.floor(viewportWidth * (viewportWidth < 1280 ? 0.5 : 0.56)),
  );
  const max = Math.min(MAX_DRAWER_WIDTH, maxByViewport);
  return Math.max(MIN_DRAWER_WIDTH, Math.min(max, Math.round(width)));
}

export interface AssistantContextValue {
  audience: AssistantAudience;
  open: boolean;
  setOpen: (v: boolean) => void;
  drawerWidth: number;
  setDrawerWidth: (width: number) => void;
  resetDrawerWidth: () => void;
  commandOpen: boolean;
  setCommandOpen: (v: boolean) => void;
  threads: AssistantThread[];
  activeThreadId: string | null;
  messages: AssistantMessage[];
  budget: ContextBudgetStatus | null;
  memories: AssistantMemoryItem[];
  models: ComposerModelItem[];
  selectedModelId: string;
  selectModel: (item: ComposerModelItem) => void;
  streaming: boolean;
  streamingText: string;
  liveSteps: ReasoningStep[];
  liveStatusLabel: string;
  orbState: OrbVisualState;
  orbStageIndex: number;
  attachments: AssistantAttachment[];
  uploadingFiles: boolean;
  pageContext: AssistantPageContext;
  openWithPrompt: (prompt: string, opts?: { sendImmediately?: boolean; extraContext?: Partial<AssistantPageContext> }) => void;
  sendMessage: (text: string) => Promise<void>;
  stopStreaming: () => void;
  selectThread: (threadId: string) => Promise<void>;
  newThread: () => void;
  deleteThread: (threadId: string) => Promise<void>;
  compactThread: (reset?: boolean) => Promise<void>;
  approveAction: (actionId: string) => Promise<void>;
  cancelAction: (actionId: string) => Promise<void>;
  uploadFiles: (files: File[], kind?: AssistantAttachment["kind"]) => Promise<void>;
  removeAttachment: (id: string) => void;
  submitFeedback: (messageId: string, rating: 1 | -1, reason?: string) => Promise<void>;
  saveMemory: (fact: string, scope?: "org" | "user") => Promise<void>;
  deleteMemory: (memoryId: string) => Promise<void>;
  buildSupportTranscript: () => string;
}

const AssistantCtx = createContext<AssistantContextValue | null>(null);

export function useAssistantSafe() {
  return useContext(AssistantCtx);
}

export function useAssistant() {
  const ctx = useContext(AssistantCtx);
  if (!ctx) throw new Error("useAssistant must be used inside AssistantProvider");
  return ctx;
}

export function AssistantProvider({
  audience,
  children,
  onHandoffSupport,
}: {
  audience: AssistantAudience;
  children: ReactNode;
  onHandoffSupport?: (prefill: string) => void;
}) {
  const pathname = usePathname() || "/";
  const { currentOrg } = useOrg();
  const { currentProject } = useProject();
  const { toast } = useToast();

  const [open, setOpen] = useState(false);
  const [drawerWidth, setDrawerWidthState] = useState(DEFAULT_DRAWER_WIDTH);
  const [commandOpen, setCommandOpen] = useState(false);
  const [threads, setThreads] = useState<AssistantThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [budget, setBudget] = useState<ContextBudgetStatus | null>(null);
  const [memories, setMemories] = useState<AssistantMemoryItem[]>([]);
  const [rawModels, setRawModels] = useState<AvailableModelOption[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<AiProviderId | null>(null);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  // True only after the user explicitly picks "Auto", so the free-model default doesn't override that choice.
  const keepAuto = useRef(false);

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [liveSteps, setLiveSteps] = useState<ReasoningStep[]>([]);
  const [liveStatusLabel, setLiveStatusLabel] = useState("Ready");
  const [orbState, setOrbState] = useState<OrbVisualState>("idle");
  const [orbStageIndex, setOrbStageIndex] = useState(0);

  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [extraCtx, setExtraCtx] = useState<Partial<AssistantPageContext>>({});
  const abortRef = useRef<AbortController | null>(null);
  const doneTimerRef = useRef<number | undefined>(undefined);

  const orgId = audience === "admin" ? null : (currentOrg?.id ?? null);

  const pageContext: AssistantPageContext = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return {
      pathname,
      audience,
      ...(orgId ? { orgId, orgName: currentOrg?.name, orgPlan: currentOrg?.plan, orgRole: currentOrg?.role } : {}),
      ...(audience === "org" && currentProject ? { projectId: currentProject.id, projectName: currentProject.name } : {}),
      ...extractRouteEntities(pathname, search),
      ...extraCtx,
    };
  }, [audience, currentOrg, currentProject, extraCtx, orgId, pathname]);

  const queryParams = useMemo(() => {
    const p = new URLSearchParams({ audience });
    if (orgId) p.set("orgId", orgId);
    return p.toString();
  }, [audience, orgId]);

  const loadBootstrap = useCallback(async () => {
    if (audience === "org" && !orgId) return;
    try {
      const [tRes, mRes, memRes] = await Promise.all([
        fetch(`/api/assistant/threads?${queryParams}`),
        fetch(`/api/assistant/models?${queryParams}`),
        fetch(`/api/assistant/memories?${queryParams}`),
      ]);
      if (tRes.ok) {
        const j = (await tRes.json()) as { threads?: AssistantThread[] };
        setThreads(j.threads ?? []);
      }
      if (mRes.ok) {
        const j = (await mRes.json()) as { models?: AvailableModelOption[] };
        setRawModels(j.models ?? []);
      }
      if (memRes.ok) {
        const j = (await memRes.json()) as { memories?: AssistantMemoryItem[] };
        setMemories(j.memories ?? []);
      }
    } catch {
      // ignore transient offline bootstrap
    }
  }, [audience, orgId, queryParams]);

  useEffect(() => {
    if (open) void loadBootstrap();
  }, [open, loadBootstrap]);

  // Global keyboard shortcuts (capture phase so child inputs/widgets don't swallow them):
  // - Cmd/Ctrl + K: Command Palette
  // - Cmd/Ctrl + /, Cmd/Ctrl + ., or Alt + A: Toggle AI Assistant sidecar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const isCmdK = mod && (e.code === "KeyK" || e.key.toLowerCase() === "k");
      if (isCmdK) {
        e.preventDefault();
        e.stopPropagation();
        setCommandOpen((v) => !v);
        return;
      }

      const isSlashToggle =
        mod &&
        !e.altKey &&
        (e.code === "Slash" || e.code === "NumpadDivide" || e.key === "/" || e.key === "?");
      const isDotToggle = mod && !e.shiftKey && !e.altKey && e.code === "Period";
      const isAltAToggle = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === "KeyA";

      if (isSlashToggle || isDotToggle || isAltAToggle) {
        e.preventDefault();
        e.stopPropagation();
        setOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => document.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);

  useEffect(() => () => window.clearTimeout(doneTimerRef.current), []);

  // Hydrate persisted sidecar width & keep it clamped on viewport resize.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY);
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed > 0) {
          setDrawerWidthState(clampDrawerWidth(parsed, window.innerWidth));
        }
      }
    } catch {
      // ignore storage errors in restricted contexts
    }
    const onResize = () => {
      setDrawerWidthState((prev) => clampDrawerWidth(prev, window.innerWidth));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const setDrawerWidth = useCallback((width: number) => {
    const next = clampDrawerWidth(width, typeof window !== "undefined" ? window.innerWidth : 1440);
    setDrawerWidthState(next);
    try {
      window.localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const resetDrawerWidth = useCallback(() => {
    setDrawerWidth(DEFAULT_DRAWER_WIDTH);
  }, [setDrawerWidth]);

  // Notify charts / ResponsiveContainers after split-pane open/close width transition completes.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 230);
    return () => window.clearTimeout(timer);
  }, [open]);

  const models: ComposerModelItem[] = useMemo(() => {
    const list: ComposerModelItem[] = [
      {
        id: "auto",
        provider: null,
        model: null,
        label: "Auto (BYOK Failover)",
        description: rawModels.length
          ? `${rawModels.length} configured BYOK option(s) active`
          : "Uses AI Studio failover order",
        level: 2,
      },
      ...rawModels.map((m) => ({
        id: `${m.provider}:${m.model}`,
        provider: m.provider,
        model: m.model,
        label: m.label,
        description: `${m.keyTier === "paid" ? "Paid key" : "Free tier"} · ${m.configuredKeys} key(s)`,
        level: modelLevelFor(m.provider, m.model),
      })),
    ];
    return list;
  }, [rawModels]);

  const freeDefault = useMemo(() => pickDefaultFreeModel(rawModels), [rawModels]);

  // Nothing chosen yet → start on a free-tier model instead of Auto failover.
  useEffect(() => {
    if (keepAuto.current || selectedProvider || selectedModel || !freeDefault) return;
    setSelectedProvider(freeDefault.provider);
    setSelectedModel(freeDefault.model);
  }, [freeDefault, selectedProvider, selectedModel]);

  const selectedModelId = selectedProvider && selectedModel ? `${selectedProvider}:${selectedModel}` : "auto";

  const selectModel = useCallback(
    async (item: ComposerModelItem) => {
      const nextProv = (item.provider as AiProviderId | null) ?? null;
      const nextMod = item.model ?? null;
      keepAuto.current = !nextProv;
      setSelectedProvider(nextProv);
      setSelectedModel(nextMod);
      if (activeThreadId) {
        await fetch(`/api/assistant/threads/${activeThreadId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orgId, audience, selectedProvider: nextProv, selectedModel: nextMod }),
        }).catch(() => undefined);
      }
    },
    [activeThreadId, audience, orgId],
  );

  const selectThread = useCallback(
    async (threadId: string) => {
      const res = await fetch(`/api/assistant/threads/${threadId}?${queryParams}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        thread: AssistantThread;
        messages: AssistantMessage[];
        budget: ContextBudgetStatus;
      };
      setActiveThreadId(data.thread.id);
      setMessages(data.messages ?? []);
      setBudget(data.budget ?? null);
      setSelectedProvider(data.thread.selectedProvider);
      setSelectedModel(data.thread.selectedModel);
      setLiveSteps([]);
      setStreamingText("");
    },
    [queryParams],
  );

  const newThread = useCallback(() => {
    abortRef.current?.abort();
    setStreaming(false);
    setActiveThreadId(null);
    setMessages([]);
    setBudget(null);
    setLiveSteps([]);
    setStreamingText("");
    setLiveStatusLabel("Ready");
    setOrbState("idle");
  }, []);

  const deleteThread = useCallback(
    async (threadId: string) => {
      await fetch(`/api/assistant/threads/${threadId}?${queryParams}`, { method: "DELETE" });
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadId === threadId) newThread();
    },
    [activeThreadId, newThread, queryParams],
  );

  const sendMessage = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || streaming) return;

      window.clearTimeout(doneTimerRef.current);
      const pendingAtts = attachments;
      const optimisticUser: AssistantMessage = {
        id: `temp-u-${Date.now()}`,
        threadId: activeThreadId ?? "pending",
        role: "user",
        content: clean,
        attachments: pendingAtts,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);
      setAttachments([]);
      setStreaming(true);
      setStreamingText("");
      setLiveSteps([]);
      setOrbState("thinking");
      setLiveStatusLabel("Thinking");
      setOrbStageIndex(0);

      const ac = new AbortController();
      abortRef.current = ac;

      try {
        const res = await fetch("/api/assistant/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            threadId: activeThreadId,
            message: clean,
            orgId,
            audience,
            selectedProvider,
            selectedModel,
            page: pageContext,
            attachments: pendingAtts,
          }),
          signal: ac.signal,
        });

        if (!res.ok || !res.body) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Request failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const line = frame
              .split("\n")
              .find((l) => l.startsWith("data: "));
            if (!line) continue;
            const ev = JSON.parse(line.slice(6)) as AssistantSseEvent;

            if (ev.type === "thread") {
              setActiveThreadId(ev.thread.id);
              setThreads((prev) => [ev.thread, ...prev.filter((t) => t.id !== ev.thread.id)]);
            } else if (ev.type === "step") {
              setLiveSteps((prev) => {
                const idx = prev.findIndex((s) => s.id === ev.step.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = ev.step;
                  return next;
                }
                return [...prev, ev.step];
              });
              if (ev.step.status === "running") {
                setLiveStatusLabel(ev.step.label.replace(/\.\.\.$/, ""));
                setOrbStageIndex((n) => (n + 1) % 4);
              }
            } else if (ev.type === "token") {
              setStreamingText((prev) => prev + ev.delta);
              setLiveStatusLabel("Composing");
            } else if (ev.type === "context_status") {
              setBudget(ev.budget);
            } else if (ev.type === "done") {
              setMessages((prev) => [...prev.filter((m) => m.id !== optimisticUser.id), { ...optimisticUser, id: `u-${Date.now()}` }, ev.message]);
              setActiveThreadId(ev.thread.id);
              setBudget(ev.budget);
              setThreads((prev) => [ev.thread, ...prev.filter((t) => t.id !== ev.thread.id)]);
              setStreamingText("");
              setLiveSteps([]);
              setOrbState("done");
              setLiveStatusLabel("Done");
              doneTimerRef.current = window.setTimeout(() => {
                setOrbState("idle");
                setLiveStatusLabel("Online");
              }, 2400);
              void loadBootstrap();
            } else if (ev.type === "error") {
              throw new Error(ev.error);
            }
          }
        }
      } catch (err) {
        if (ac.signal.aborted) {
          setMessages((prev) => [
            ...prev,
            {
              id: `stopped-${Date.now()}`,
              threadId: activeThreadId ?? "",
              role: "assistant",
              content: "Response stopped.",
              createdAt: new Date().toISOString(),
            },
          ]);
          setOrbState("idle");
          setLiveStatusLabel("Stopped");
        } else {
          const msg = err instanceof Error ? err.message : "Assistant error";
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              threadId: activeThreadId ?? "",
              role: "assistant",
              content: `Error: ${msg}`,
              createdAt: new Date().toISOString(),
            },
          ]);
          setOrbState("error");
          setLiveStatusLabel("Error");
          toast({ title: "Assistant error", description: msg, variant: "destructive" });
        }
      } finally {
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [activeThreadId, attachments, audience, loadBootstrap, orgId, pageContext, selectedModel, selectedProvider, streaming, toast],
  );

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const openWithPrompt = useCallback(
    (prompt: string, opts?: { sendImmediately?: boolean; extraContext?: Partial<AssistantPageContext> }) => {
      if (opts?.extraContext) setExtraCtx(opts.extraContext);
      setOpen(true);
      if (opts?.sendImmediately !== false) {
        window.setTimeout(() => void sendMessage(prompt), 60);
      }
    },
    [sendMessage],
  );

  const compactThread = useCallback(
    async (reset = false) => {
      if (!activeThreadId) return;
      const res = await fetch(`/api/assistant/threads/${activeThreadId}/compact`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgId, audience, reset }),
      });
      if (!res.ok) {
        toast({ title: "Could not compact context", variant: "destructive" });
        return;
      }
      await selectThread(activeThreadId);
      toast({
        title: reset ? "Context cleared" : "Conversation summarized",
        description: reset ? "Prompt context reset for fresh turns." : "Older turns compressed into rolling summary to free context space.",
      });
    },
    [activeThreadId, audience, orgId, selectThread, toast],
  );

  const runConfirm = useCallback(
    async (actionId: string, decision: "approve" | "cancel") => {
      const res = await fetch("/api/assistant/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actionId, decision, orgId, audience }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast({ title: "Action failed", description: json.error || "Could not run action", variant: "destructive" });
        return;
      }
      if (activeThreadId) await selectThread(activeThreadId);
      toast({
        title: decision === "approve" ? "Action executed" : "Action cancelled",
      });
    },
    [activeThreadId, audience, orgId, selectThread, toast],
  );

  const uploadFiles = useCallback(
    async (files: File[], kind: AssistantAttachment["kind"] = "cv") => {
      if (!files.length) return;
      setUploadingFiles(true);
      try {
        const fd = new FormData();
        if (orgId) fd.set("orgId", orgId);
        fd.set("audience", audience);
        fd.set("kind", kind);
        if (pageContext.projectId) fd.set("projectId", pageContext.projectId);
        for (const f of files) fd.append("files", f);

        const res = await fetch("/api/assistant/upload", { method: "POST", body: fd });
        const json = (await res.json().catch(() => ({}))) as { attachments?: AssistantAttachment[]; error?: string };
        if (!res.ok) throw new Error(json.error || "Upload failed");
        setAttachments((prev) => [...prev, ...(json.attachments ?? [])]);
        toast({
          title: `Parsed ${json.attachments?.length ?? 0} file(s)`,
          description: "Ready in chat — ask to create a batch or add candidates.",
        });
      } catch (err) {
        toast({
          title: "File upload failed",
          description: err instanceof Error ? err.message : "Could not parse file",
          variant: "destructive",
        });
      } finally {
        setUploadingFiles(false);
      }
    },
    [audience, orgId, pageContext.projectId, toast],
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const submitFeedback = useCallback(
    async (messageId: string, rating: 1 | -1, reason?: string) => {
      if (!activeThreadId) return;
      await fetch(`/api/assistant/threads/${activeThreadId}/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgId, audience, messageId, rating, reason }),
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, feedbackRating: rating, feedbackReason: reason ?? null } : m)),
      );
    },
    [activeThreadId, audience, orgId],
  );

  const saveMemory = useCallback(
    async (fact: string, scope: "org" | "user" = orgId ? "org" : "user") => {
      const res = await fetch("/api/assistant/memories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgId, audience, fact, scope }),
      });
      if (res.ok) {
        const j = (await res.json()) as { memory?: AssistantMemoryItem };
        if (j.memory) setMemories((prev) => [j.memory!, ...prev.filter((x) => x.id !== j.memory!.id)]);
      }
    },
    [audience, orgId],
  );

  const deleteMemory = useCallback(
    async (memoryId: string) => {
      await fetch(`/api/assistant/memories?${queryParams}&memoryId=${encodeURIComponent(memoryId)}`, {
        method: "DELETE",
      });
      setMemories((prev) => prev.filter((m) => m.id !== memoryId));
    },
    [queryParams],
  );

  const buildSupportTranscript = useCallback(() => {
    const lines = [
      `Page: ${pageContext.pathname}`,
      orgId ? `Organization: ${currentOrg?.name ?? orgId}` : "Scope: Platform Admin",
      "",
      ...messages.slice(-10).map((m) => `${m.role === "user" ? "Staff" : "AI"}: ${m.content}`),
    ];
    return lines.join("\n").slice(0, 3500);
  }, [currentOrg?.name, messages, orgId, pageContext.pathname]);

  const value: AssistantContextValue = {
    audience,
    open,
    setOpen,
    drawerWidth,
    setDrawerWidth,
    resetDrawerWidth,
    commandOpen,
    setCommandOpen,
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
    openWithPrompt,
    sendMessage,
    stopStreaming,
    selectThread,
    newThread,
    deleteThread,
    compactThread,
    approveAction: (id) => runConfirm(id, "approve"),
    cancelAction: (id) => runConfirm(id, "cancel"),
    uploadFiles,
    removeAttachment,
    submitFeedback,
    saveMemory,
    deleteMemory,
    buildSupportTranscript: () => {
      const txt = buildSupportTranscript();
      onHandoffSupport?.(txt);
      return txt;
    },
  };

  return <AssistantCtx.Provider value={value}>{children}</AssistantCtx.Provider>;
}
