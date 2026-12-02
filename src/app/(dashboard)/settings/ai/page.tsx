"use client";

import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { useOrg } from "@/components/org-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SortableList } from "@/components/ui/sortable-list";
import { AskAiButton } from "@/components/assistant/ask-ai-button";
import {
  PROVIDER_CAPS,
  checkVoiceModel,
  sttBlockedReason,
  voiceBlockedReason,
} from "@/lib/ai/capabilities";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import {
  Check,
  ExternalLink,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Mic,
  MicOff,
  X,
  XCircle,
  CheckCircle2,
  Type,
  Globe,
  Key,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import React, { useEffect, useMemo, useRef, useState } from "react";

type ProviderId = "openai" | "gemini" | "nvidia" | "anthropic" | "groq" | "custom";

/** Must match server `MAX_KEYS_PER_PROVIDER` in credentials.ts */
const MAX_PROVIDER_KEYS = 5;

/** One API key row. `keep` = index of the already-saved key it represents (null = new). */
type KeySlot = { id: string; keep: number | null; value: string; tier: "free" | "paid" };

let slotCounter = 0;
const newSlot = (keep: number | null = null, tier: "free" | "paid" = "free"): KeySlot => ({
  id: `slot-${++slotCounter}`,
  keep,
  value: "",
  tier,
});
const emptySlots = (): Record<ProviderId, KeySlot[]> => ({
  openai: [newSlot()],
  gemini: [newSlot()],
  nvidia: [newSlot()],
  anthropic: [newSlot()],
  groq: [newSlot()],
  custom: [newSlot()],
});

// Official vector logos
function OpenAiLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("h-5 w-5", className)}
    >
      <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1683a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4947zm-9.66-4.1354a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1401-1.6564zm-1.1214-9.6108a4.4755 4.4755 0 0 1 2.3418-1.9729v.1656l.0048 5.5164a.7854.7854 0 0 0 .388.6766l5.8427 3.3685-2.02 1.1683a.0757.0757 0 0 1-.0663 0L3.86 14.5422a4.4992 4.4992 0 0 1-1.3815-5.8592zm16.5908 3.061l-5.8428-3.3733 2.02-1.1635a.0757.0757 0 0 1 .0663 0l4.8988 2.8291a4.504 4.504 0 0 1 1.3815 5.8592 4.4755 4.4755 0 0 1-2.3418 1.9729v-.1656l-.0048-5.5164a.7854.7854 0 0 0-.388-.6766zm2.4608-4.4755l-.142-.0852-4.783-2.7582a.7712.7712 0 0 0-.7806 0L9.969 7.8286V5.4962a.0804.0804 0 0 1 .0332-.0615l4.8797-2.8196a4.4992 4.4992 0 0 1 6.1401 1.6564 4.4708 4.4708 0 0 1 .5346 3.0137zM8.3077 12.871l-2.02-1.1635a.0804.0804 0 0 1-.038-.052V6.0728a4.504 4.504 0 0 1 4.4945-4.4947 4.4755 4.4755 0 0 1 2.8764 1.0408l-.1419.0804-4.7783 2.7582a.7948.7948 0 0 0-.3927.6813zm1.0978-2.0677l2.6074-1.5045 2.6074 1.5045v3.009l-2.6074 1.5045-2.6074-1.5045z" />
    </svg>
  );
}

function GeminiLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={cn("h-5 w-5", className)}>
      <defs>
        <linearGradient id="gemini-bento-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1E88E5" />
          <stop offset="50%" stopColor="#8E24AA" />
          <stop offset="100%" stopColor="#E53935" />
        </linearGradient>
      </defs>
      <path
        d="M12 0C12 6.627 6.627 12 0 12C6.627 12 12 17.373 12 24C12 17.373 17.373 12 24 12C17.373 12 12 6.627 12 0Z"
        fill="url(#gemini-bento-grad)"
      />
    </svg>
  );
}

function NvidiaLogo({ className }: { className?: string }) {
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("h-5 w-5 text-[#76B900]", className)}
    >
      <path d="M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z" />
    </svg>
  );
}

function AnthropicLogo({ className }: { className?: string }) {
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("h-5 w-5 text-[#D97757]", className)}
    >
      <path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z" />
    </svg>
  );
}

function GroqLogo({ className }: { className?: string }) {
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("h-5 w-5 text-[#F55036]", className)}
    >
      <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.5 14.25h-2.25v-1.35c0-.62-.5-1.12-1.12-1.12H10.9c-1.45 0-2.62-1.18-2.62-2.63V8.55c0-.41.34-.75.75-.75h2.25c.41 0 .75.34.75.75v2.4c0 .21.17.38.38.38h1.72c1.45 0 2.62 1.17 2.62 2.62v2.55c0 .41-.34.75-.75.75z" />
    </svg>
  );
}

function CustomLlmLogo({ className }: { className?: string }) {
  return (
    <Server className={cn("h-5 w-5 text-indigo-500 dark:text-indigo-400", className)} />
  );
}

interface ProviderMeta {
  id: ProviderId;
  name: string;
  hint: string;
  howTo: string;
  consoleUrl: string;
  consoleLabel: string;
  logo: React.ComponentType<{ className?: string }>;
  badgeContainer: string;
  needsBaseUrl?: boolean;
  basePlaceholder?: string;
  keyPlaceholder: string;
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: "openai",
    name: "OpenAI",
    hint: "ChatGPT, GPT-4o, o1 & o3 models",
    howTo: "Sign in to the OpenAI Platform, open API keys, create a secret key, then paste it here.",
    consoleUrl: "https://platform.openai.com/api-keys",
    consoleLabel: "OpenAI API keys",
    logo: OpenAiLogo,
    badgeContainer: "bg-zinc-950 text-white dark:bg-zinc-900 border-zinc-800 shadow-sm",
    keyPlaceholder: "sk-...",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    hint: "Gemini Flash / Pro models",
    howTo: "Open Google AI Studio, create an API key for your Google account, then paste it here.",
    consoleUrl: "https://aistudio.google.com/apikey",
    consoleLabel: "Google AI Studio",
    logo: GeminiLogo,
    badgeContainer: "bg-blue-500/10 border-blue-500/20 shadow-sm",
    keyPlaceholder: "AIza...",
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    hint: "NVIDIA NIM / NGC microservices",
    howTo: "Sign in to NVIDIA Build, open API keys under settings, generate a key, then paste it here.",
    consoleUrl: "https://build.nvidia.com/settings/api-keys",
    consoleLabel: "NVIDIA API keys",
    logo: NvidiaLogo,
    badgeContainer: "bg-zinc-950 text-[#76B900] border-[#76B900]/30 shadow-sm",
    keyPlaceholder: "nvapi-...",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    hint: "Claude Sonnet, Haiku, Opus",
    howTo: "Open the Anthropic Console, go to API keys, create a key, then paste it here.",
    consoleUrl: "https://console.anthropic.com/settings/keys",
    consoleLabel: "Anthropic Console",
    logo: AnthropicLogo,
    badgeContainer: "bg-[#D97757]/10 border-[#D97757]/30 shadow-sm",
    keyPlaceholder: "sk-ant-...",
  },
  {
    id: "groq",
    name: "Groq",
    hint: "Ultra-fast Llama / GPT-OSS inference",
    howTo: "Sign in to GroqCloud, open API Keys, create a key, then paste it here.",
    consoleUrl: "https://console.groq.com/keys",
    consoleLabel: "GroqCloud API keys",
    logo: GroqLogo,
    badgeContainer: "bg-[#F55036]/10 border-[#F55036]/30 shadow-sm",
    keyPlaceholder: "gsk_...",
  },
  {
    id: "custom",
    name: "Custom / Local Endpoint",
    hint: "Ollama, vLLM, LiteLLM, or any OpenAI-compatible server",
    howTo: "Point Base URL at your local or remote OpenAI-compatible API (e.g. Ollama on :11434/v1). API key is optional for many local setups.",
    consoleUrl: "https://ollama.com/download",
    consoleLabel: "Ollama download",
    logo: CustomLlmLogo,
    badgeContainer: "bg-indigo-500/10 border-indigo-500/25 shadow-sm",
    needsBaseUrl: true,
    basePlaceholder: "http://127.0.0.1:11434/v1",
    keyPlaceholder: "optional (ollama often unused)",
  },
];

const TEXT_TASKS: Record<string, { title: string; hint: string }> = {
  screening: { title: "Screening (light)", hint: "Simple screens · light follow-ups" },
  standard: { title: "Standard", hint: "Default rounds · moderate follow-ups" },
  heavy: { title: "Heavy / multi-level", hint: "Deep probes · deep follow-ups" },
  report: { title: "Reports & scoring", hint: "Post-interview analysis" },
  resume: { title: "Resume / CV parse", hint: "PDF extraction & profiling" },
  generate: {
    title: "Question generation",
    hint: "AI interview builder · reject-reason draft",
  },
  round2_live: { title: "Round 2 · live copilot", hint: "Live analysis · claims · next-question suggestions" },
  round2_scoring: { title: "Round 2 · live scoring", hint: "Suggested rubric scores during the interview" },
  round2_report: { title: "Round 2 · final report", hint: "Report after the interview ends" },
  round2_transcript: {
    title: "Round 2 · transcript (speech-to-text)",
    hint: "Same engines as round 1 — Gemini / OpenAI / Groq / Custom Whisper (Claude & NVIDIA have no STT)",
  },
};

const PROVIDER_SHORT: Record<ProviderId, string> = {
  openai: "OpenAI",
  gemini: "Gemini",
  nvidia: "NVIDIA",
  anthropic: "Anthropic",
  groq: "Groq",
  custom: "Custom",
};

type ProviderRow = {
  apiKeyHint: string | null;
  apiKeyHints: (string | null)[];
  keyCount: number;
  keyTiers?: ("free" | "paid")[];
  maxKeys: number;
  baseUrl?: string;
  textModel?: string;
  voiceModel?: string;
  defaultModel?: string;
  configured: boolean;
};

type Scope = "voice" | "text";

function SectionHeader({
  icon: Icon,
  title,
  description,
  tone,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  tone: "voice" | "text";
}) {
  return (
    <div className="flex items-start gap-3">
      <div
        className={cn(
          "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
          tone === "voice"
            ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            : "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400",
        )}
      >
        <Icon className="h-[18px] w-[18px]" />
      </div>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

export default function AiSettingsPage() {
  const { currentOrg } = useOrg();
  const { can: canPerm } = useOrgPermissions();
  const orgId = currentOrg?.id ?? "";
  const role = (currentOrg?.role ?? "").toUpperCase();
  const canEdit = canPerm("ai_keys.manage", role === "OWNER" || role === "ADMIN");
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const query = trpc.aiSettings.get.useQuery({ organizationId: orgId }, { enabled: !!orgId });

  const [keySlots, setKeySlots] = useState<Record<ProviderId, KeySlot[]>>(emptySlots);
  const [showKeys, setShowKeys] = useState<Record<ProviderId, boolean>>({
    openai: false,
    gemini: false,
    nvidia: false,
    anthropic: false,
    groq: false,
    custom: false,
  });
  const [customBase, setCustomBase] = useState("");
  const [customVoiceModel, setCustomVoiceModel] = useState("");
  const [textModels, setTextModels] = useState<Record<ProviderId, string>>({
    openai: "",
    gemini: "",
    nvidia: "",
    anthropic: "",
    groq: "",
    custom: "",
  });
  const [fetchedModels, setFetchedModels] = useState<
    Partial<Record<ProviderId, { id: string; name?: string }[]>>
  >({});
  const [routing, setRouting] = useState<Record<string, ProviderId[]>>({});
  const [voiceWarning, setVoiceWarning] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{ id: ProviderId | "routing"; type: "save" | "clear" } | null>(null);
  const [testingProvider, setTestingProvider] = useState<ProviderId | null>(null);
  /** Skip re-hydrate on identical server key state so focus-refetch does not wipe draft backup slots. */
  const hydratedSig = useRef("");

  useEffect(() => {
    if (!query.data || !orgId) return;
    const sig = `${orgId}:${query.data.providers
      .map(
        (p) =>
          `${p.id}:${p.keyCount}:${(p.apiKeyHints ?? []).join(",")}:${(p as ProviderRow).textModel ?? ""}:${(p as ProviderRow).voiceModel ?? ""}:${(p as ProviderRow).baseUrl ?? ""}`,
      )
      .join("|")}`;
    if (hydratedSig.current === sig) return;
    hydratedSig.current = sig;

    const custom = query.data.providers.find((p) => p.id === "custom");
    setCustomBase(custom?.baseUrl ?? "");
    setCustomVoiceModel(custom?.voiceModel ?? "");
    const nextModels: Record<ProviderId, string> = {
      openai: "",
      gemini: "",
      nvidia: "",
      anthropic: "",
      groq: "",
      custom: "",
    };
    const nextSlots = emptySlots();
    for (const p of query.data.providers) {
      const id = p.id as ProviderId;
      nextModels[id] = (p as ProviderRow).textModel?.trim() || (p as ProviderRow).defaultModel || "";
      if ((p.keyCount || 0) > 0) {
        nextSlots[id] = Array.from({ length: p.keyCount }, (_, i) =>
          newSlot(i, p.keyTiers?.[i] === "paid" ? "paid" : "free"),
        );
      }
    }
    setTextModels(nextModels);
    setKeySlots(nextSlots);
    setRouting(query.data.routing as Record<string, ProviderId[]>);
  }, [query.data, orgId]);

  const saveKeys = trpc.aiSettings.saveProviderKeys.useMutation({
    onSuccess: () => {
      void utils.aiSettings.get.invalidate();
      toast({ title: "Provider saved" });
      setPendingAction(null);
    },
    onError: (e) => {
      toast({ title: "Could not save", description: e.message, variant: "destructive" });
      setPendingAction(null);
    },
  });
  const clearProvider = trpc.aiSettings.clearProvider.useMutation({
    onSuccess: () => {
      void utils.aiSettings.get.invalidate();
      toast({ title: "Provider keys cleared" });
      setPendingAction(null);
    },
    onError: (e) => {
      toast({ title: "Could not clear", description: e.message, variant: "destructive" });
      setPendingAction(null);
    },
  });
  const saveRouting = trpc.aiSettings.saveRouting.useMutation({
    onSuccess: () => {
      void utils.aiSettings.get.invalidate();
      toast({ title: "Priority saved" });
      setPendingAction(null);
    },
    onError: (e) => {
      toast({ title: "Could not save priority", description: e.message, variant: "destructive" });
      setPendingAction(null);
    },
  });
  const testProvider = trpc.aiSettings.testProvider.useMutation({
    onSuccess: (res, vars) => {
      setFetchedModels((prev) => ({
        ...prev,
        [vars.providerId]: res.models.map((m) => ({ id: m.id, name: m.displayName })),
      }));
      toast({ title: "Models fetched", description: `${res.count} models from ${vars.providerId}` });
      setTestingProvider(null);
      void utils.aiSettings.listCatalog.invalidate();
    },
    onError: (e) => {
      toast({ title: "Test failed", description: e.message, variant: "destructive" });
      setTestingProvider(null);
    },
  });

  const busy =
    saveKeys.isLoading || clearProvider.isLoading || saveRouting.isLoading || testProvider.isLoading;

  const voiceCheck = useMemo(
    () => (customVoiceModel.trim() ? checkVoiceModel(customVoiceModel) : null),
    [customVoiceModel],
  );

  if (!orgId || query.isLoading || !query.data) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const byId = Object.fromEntries(query.data.providers.map((p) => [p.id, p])) as unknown as Record<ProviderId, ProviderRow>;
  const envFallback = query.data.envFallback;
  const maxKeys = Math.min(
    MAX_PROVIDER_KEYS,
    query.data.providers[0]?.maxKeys ?? MAX_PROVIDER_KEYS,
  );
  const providerMeta = Object.fromEntries(PROVIDERS.map((m) => [m.id, m])) as Record<ProviderId, ProviderMeta>;

  const addBackupKey = (pid: ProviderId) => {
    setKeySlots((prev) => {
      const cur = prev[pid] ?? [newSlot()];
      if (cur.length >= maxKeys) return prev;
      return { ...prev, [pid]: [...cur, newSlot()] };
    });
  };

  /** Move a provider up/down in a priority list (Primary = index 0). */
  const movePriority = (task: string, index: number, dir: -1 | 1) => {
    setRouting((prev) => {
      const list = [...(prev[task] ?? [])];
      const j = index + dir;
      if (j < 0 || j >= list.length) return prev;
      const tmp = list[index]!;
      list[index] = list[j]!;
      list[j] = tmp;
      return { ...prev, [task]: list };
    });
  };

  const isConfigured = (id: ProviderId) => {
    const row = byId[id];
    return (row?.keyCount ?? 0) > 0 || (id === "custom" && !!row?.baseUrl) || !!envFallback[id];
  };
  const configuredCount = PROVIDERS.filter((p) => isConfigured(p.id)).length;

  const draftKeyFor = (pid: ProviderId) =>
    (keySlots[pid] ?? []).map((s) => s.value.trim()).find(Boolean) || undefined;

  const canTestProvider = (pid: ProviderId) => {
    const row = byId[pid];
    return (row?.keyCount ?? 0) > 0 || !!draftKeyFor(pid) || (pid === "custom" && !!customBase.trim());
  };

  const handleTestProvider = (pid: ProviderId) => {
    if (!canTestProvider(pid)) {
      toast({ title: "Add an API key first", description: "Paste a key, then Test to list models." });
      return;
    }
    setTestingProvider(pid);
    testProvider.mutate({
      organizationId: orgId,
      providerId: pid,
      apiKey: draftKeyFor(pid),
      ...(pid === "custom" ? { baseUrl: customBase.trim() || undefined } : {}),
    });
  };

  const handleSaveKeys = (p: ProviderMeta) => {
    if (p.id === "custom" && customVoiceModel.trim() && voiceCheck && !voiceCheck.ok) {
      toast({ title: "Can't save this voice model", description: voiceCheck.reason, variant: "destructive" });
      return;
    }
    setPendingAction({ id: p.id, type: "save" });
    saveKeys.mutate({
      organizationId: orgId,
      providerId: p.id,
      slots: (keySlots[p.id] ?? []).map((sl) => ({
        keep: sl.keep,
        value: sl.value.trim() || undefined,
        tier: sl.tier,
      })),
      textModel: textModels[p.id]?.trim() || null,
      ...(p.needsBaseUrl
        ? {
            baseUrl: customBase.trim() || null,
            voiceModel: customVoiceModel.trim() || null,
          }
        : {}),
    });
  };

  const handleClear = (p: ProviderMeta) => {
    setPendingAction({ id: p.id, type: "clear" });
    clearProvider.mutate({ organizationId: orgId, providerId: p.id });
  };

  /** Provider card. Custom renders in both sections and shares one set of keys. */
  const renderCard = (p: ProviderMeta, scope: Scope) => {
    const row = byId[p.id];
    const caps = PROVIDER_CAPS[p.id];
    const slots = keySlots[p.id] ?? [newSlot()];
    const hints = row?.apiKeyHints ?? [];
    const hasOrg = (row?.keyCount ?? 0) > 0 || (p.id === "custom" && !!row?.baseUrl);
    const hasEnv = !!envFallback[p.id];
    const isCustom = p.id === "custom";
    const isCurrentSaving = pendingAction?.id === p.id && pendingAction.type === "save";
    const isCurrentClearing = pendingAction?.id === p.id && pendingAction.type === "clear";
    const LogoComponent = p.logo;
    const voiceBlocked = voiceBlockedReason(p.id);

    return (
      <div
        key={`${p.id}-${scope}`}
        className="group relative flex flex-col rounded-2xl border bg-card/70 p-5 transition-all duration-200 hover:border-border/80 hover:shadow-sm"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-transform duration-200 group-hover:scale-105",
                p.badgeContainer,
              )}
            >
              <LogoComponent />
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-foreground">{p.name}</h3>
              <p className="line-clamp-1 text-xs text-muted-foreground">{p.hint}</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {hasOrg || hasEnv ? (
              <Badge
                variant="outline"
                className="gap-1 border-emerald-500/25 bg-emerald-500/10 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
              >
                <Check className="h-3 w-3" />
                {hasOrg ? `${row?.keyCount ?? 0} key${(row?.keyCount ?? 0) === 1 ? "" : "s"}` : "Env"}
              </Badge>
            ) : (
              <Badge variant="secondary" className="py-0.5 text-[11px] font-normal text-muted-foreground">
                Not configured
              </Badge>
            )}
          </div>
        </div>

        {/* Capability strip */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="gap-1 text-[10px] font-normal">
            <Type className="h-3 w-3" /> Text
          </Badge>
          {scope === "voice" ? (
            <Badge className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-[10px] font-normal text-emerald-700 dark:text-emerald-300">
              <Mic className="h-3 w-3" /> Voice
            </Badge>
          ) : (
            <Badge variant="outline" className="gap-1 text-[10px] font-normal text-muted-foreground">
              <MicOff className="h-3 w-3" /> No voice
            </Badge>
          )}
        </div>
        <p className="mt-2 text-sm text-foreground/90">{caps.summary}</p>

        {voiceBlocked && (
          <div className="mt-3 flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>
              <span className="font-semibold">Not for voice interviews.</span> {voiceBlocked}
            </p>
          </div>
        )}

        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            You can use this key for
          </p>
          <div className="flex flex-wrap gap-1.5">
            {caps.usedFor
              .filter((u) => (scope === "text" && isCustom ? !u.startsWith("Voice") : true))
              .map((u) => (
                <span key={u} className="rounded-md border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                  {u}
                </span>
              ))}
          </div>
        </div>

        <details className="group/d mt-3 rounded-lg border bg-background/40 text-xs">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 font-medium text-muted-foreground hover:text-foreground">
            Strengths &amp; limits
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open/d:rotate-180" />
          </summary>
          <div className="grid gap-3 border-t px-3 py-3 sm:grid-cols-2">
            <div>
              <p className="mb-1 font-medium text-emerald-600 dark:text-emerald-400">Why use it</p>
              <ul className="list-inside list-disc space-y-1 text-muted-foreground">
                {caps.pros.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-1 font-medium text-amber-600 dark:text-amber-400">Limits</p>
              <ul className="list-inside list-disc space-y-1 text-muted-foreground">
                {caps.limits.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          </div>
        </details>

        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {p.howTo}{" "}
          <Link
            href={p.consoleUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
          >
            {p.consoleLabel}
            <ExternalLink className="h-3 w-3" />
          </Link>
        </p>

        <div className="mt-4 space-y-3">
          {isCustom && (
            <>
              <div className="rounded-md bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
                One custom endpoint powers both sections — endpoint and keys are shared, the model is set per use.
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <Globe className="h-3 w-3 text-muted-foreground" />
                  <Label className="text-xs font-medium text-muted-foreground">Base URL</Label>
                </div>
                <Input
                  placeholder={p.basePlaceholder}
                  value={customBase}
                  onChange={(e) => setCustomBase(e.target.value)}
                  disabled={!canEdit || busy}
                  className="bg-background/80 font-mono text-xs"
                />
              </div>

              {scope === "voice" ? (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">Voice model (realtime)</Label>
                  <Input
                    placeholder="gpt-4o-realtime-preview"
                    value={customVoiceModel}
                    onChange={(e) => setCustomVoiceModel(e.target.value)}
                    disabled={!canEdit || busy}
                    aria-invalid={voiceCheck ? !voiceCheck.ok : undefined}
                    className={cn(
                      "bg-background/80 font-mono text-xs",
                      voiceCheck && !voiceCheck.ok && "border-destructive focus-visible:ring-destructive",
                    )}
                  />
                  {voiceCheck ? (
                    voiceCheck.ok ? (
                      <p className="flex items-start gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {voiceCheck.note}
                      </p>
                    ) : (
                      <p className="flex items-start gap-1.5 text-[11px] text-destructive">
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          <span className="font-semibold">Can&apos;t add this to voice.</span> {voiceCheck.reason}
                        </span>
                      </p>
                    )
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Must be a realtime model that speaks the OpenAI Realtime protocol. Leave empty to keep this
                      endpoint chat-only.
                    </p>
                  )}
                </div>
              ) : null}
            </>
          )}

          {/* Default chat model — all providers */}
          {(scope === "text" || !isCustom) && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Default chat model</Label>
              <Input
                list={`models-pick-${p.id}-${scope}`}
                placeholder={row?.defaultModel ?? "Select or type a model id"}
                value={textModels[p.id] ?? ""}
                onChange={(e) => setTextModels((prev) => ({ ...prev, [p.id]: e.target.value }))}
                disabled={!canEdit || busy}
                className="bg-background/80 font-mono text-xs"
              />
              <datalist id={`models-pick-${p.id}-${scope}`}>
                {(fetchedModels[p.id] ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name && m.name !== m.id ? m.name : m.id}
                  </option>
                ))}
              </datalist>
              <p className="text-[11px] text-muted-foreground">
                Used when Studio has no hop for a task. Hit Test to load models from this API key.
              </p>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Key className="h-3 w-3" />
                API keys · up to {maxKeys} (primary + backups)
              </Label>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {slots.length} / {maxKeys}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Drag ⋮⋮ to set failover order. Free / Paid = account type. Paste each key before Save — empty
              backup rows are dropped on save.
            </p>
            <SortableList
              items={slots}
              getKey={(sl) => sl.id}
              disabled={!canEdit || busy}
              onReorder={(next) => setKeySlots((prev) => ({ ...prev, [p.id]: next }))}
            >
              {(slot, i, handle) => (
                <div className="flex items-center gap-1.5">
                  {handle ?? <span className="w-5 shrink-0" />}
                  <span
                    className={cn(
                      "w-14 shrink-0 text-[10px] font-medium",
                      i === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
                    )}
                  >
                    {i === 0 ? "Primary" : `Backup ${i}`}
                  </span>
                  <div className="relative min-w-0 flex-1">
                    <Input
                      type={showKeys[p.id] ? "text" : "password"}
                      autoComplete="off"
                      placeholder={
                        slot.keep != null && hints[slot.keep]
                          ? `Saved (${hints[slot.keep]}) — leave blank to keep`
                          : p.keyPlaceholder
                      }
                      value={slot.value}
                      onChange={(e) =>
                        setKeySlots((prev) => ({
                          ...prev,
                          [p.id]: (prev[p.id] ?? []).map((x) =>
                            x.id === slot.id ? { ...x, value: e.target.value } : x,
                          ),
                        }))
                      }
                      disabled={!canEdit || busy}
                      className="bg-background/80 pr-9 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKeys((s) => ({ ...s, [p.id]: !s[p.id] }))}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                      tabIndex={-1}
                    >
                      {showKeys[p.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <select
                    aria-label="API key type"
                    value={slot.tier}
                    disabled={!canEdit || busy}
                    onChange={(e) => {
                      const tier = e.target.value === "paid" ? "paid" : "free";
                      setKeySlots((prev) => ({
                        ...prev,
                        [p.id]: (prev[p.id] ?? []).map((x) =>
                          x.id === slot.id ? { ...x, tier } : x,
                        ),
                      }));
                    }}
                    className="h-9 w-[5.5rem] shrink-0 rounded-md border bg-background/80 px-1.5 text-xs"
                  >
                    <option value="free">Free</option>
                    <option value="paid">Paid</option>
                  </select>
                  {canEdit && slots.length > 1 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                      disabled={busy}
                      onClick={() =>
                        setKeySlots((prev) => ({
                          ...prev,
                          [p.id]: (prev[p.id] ?? []).filter((x) => x.id !== slot.id),
                        }))
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </SortableList>
            {canEdit && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 w-full text-xs sm:w-auto"
                disabled={busy || slots.length >= maxKeys}
                onClick={() => addBackupKey(p.id)}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {slots.length >= maxKeys
                  ? `Max ${maxKeys} keys reached`
                  : `Add backup key (${slots.length + 1}/${maxKeys})`}
              </Button>
            )}
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/40 pt-3">
              {hasOrg && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => handleClear(p)}
                  className="h-8 text-xs text-muted-foreground transition-colors hover:text-destructive"
                >
                  {isCurrentClearing ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Clear all
                </Button>
              )}
              {canTestProvider(p.id) && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => handleTestProvider(p.id)}
                  className="h-8 text-xs"
                >
                  {testingProvider === p.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Test · fetch models
                  {(fetchedModels[p.id]?.length ?? 0) > 0
                    ? ` (${fetchedModels[p.id]!.length})`
                    : ""}
                </Button>
              )}
              <Button size="sm" disabled={busy} onClick={() => handleSaveKeys(p)} className="h-8 text-xs font-medium">
                {isCurrentSaving ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  `Save ${p.name}`
                )}
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const voiceList = routing.voice ?? [];
  const customVoiceOk = !!customVoiceModel.trim() && !!voiceCheck?.ok;

  const addToVoice = (pid: ProviderId) => {
    const blocked = voiceBlockedReason(pid);
    if (blocked) {
      setVoiceWarning(blocked);
      return;
    }
    if (pid === "custom" && !customVoiceOk) {
      setVoiceWarning(
        voiceCheck && !voiceCheck.ok
          ? `Custom endpoint can't be added: ${voiceCheck.reason}`
          : "Set a realtime voice model on the Custom card (Voice section) first — Custom only joins voice with a model that supports it.",
      );
      return;
    }
    setVoiceWarning(null);
    setRouting((prev) => ({ ...prev, voice: [...(prev.voice ?? []), pid] }));
  };

  const savePriority = () => {
    setPendingAction({ id: "routing", type: "save" });
    saveRouting.mutate({ organizationId: orgId, routing });
  };

  const voiceProviders = PROVIDERS.filter((p) => p.id === "openai" || p.id === "gemini");
  const textProviders = PROVIDERS.filter(
    (p) => p.id === "anthropic" || p.id === "nvidia" || p.id === "groq",
  );
  const customProvider = PROVIDERS.find((p) => p.id === "custom")!;

  return (
    <div className="mx-auto max-w-5xl space-y-10 pb-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Providers</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Every provider supports up to {maxKeys} keys (1 primary + backups). On rate limits we try the next
            key, then the next provider. Then open{" "}
            <Link href="/settings/ai/studio" className="font-medium text-foreground underline underline-offset-2">
              Studio
            </Link>{" "}
            to pick models and preview ₹ cost.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AskAiButton
            label="Diagnose setup"
            prompt="Diagnose my workspace BYOK AI keys, failover routing, and usage."
          />
          <Badge variant="outline" className="px-2.5 py-1 text-xs">
            <span className="mr-1 font-semibold text-foreground">{configuredCount} / {PROVIDERS.length}</span>
            <span className="text-muted-foreground">with keys</span>
          </Badge>
        </div>
      </div>

      {/* Voice + text */}
      <section className="space-y-4">
        <SectionHeader
          icon={Mic}
          tone="voice"
          title="Voice & text providers"
          description="These can run live voice interviews as well as everything text-based."
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {voiceProviders.map((p) => renderCard(p, "voice"))}
          <div className="md:col-span-2">{renderCard(customProvider, "voice")}</div>
        </div>
      </section>

      {/* Text only */}
      <section className="space-y-4">
        <SectionHeader
          icon={Type}
          tone="text"
          title="Text-only providers"
          description="No voice models. Use them for chat interviews, reports, CV parsing and question generation — and as backups."
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {textProviders.map((p) => renderCard(p, "text"))}
          <div className="md:col-span-2">{renderCard(customProvider, "text")}</div>
        </div>
      </section>

      {/* Priority */}
      <section className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Provider priority</h2>
            <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
              {canEdit
                ? "Drag the grip, or use ↑ ↓, to set Primary (top) vs backups. "
                : "View only — "}
              Top = tried first. Reject-reason drafts use{" "}
              <span className="font-medium">Question generation</span> — keep a second keyed provider so
              quota on one does not block drafts.
            </p>
          </div>
          {canEdit && (
            <Button size="sm" className="h-8 text-xs" disabled={busy} onClick={savePriority}>
              {pendingAction?.id === "routing" && saveRouting.isLoading ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save priority"
              )}
            </Button>
          )}
        </div>

        {!canEdit && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-100"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>
              Drag / Add / Save need org <span className="font-semibold">Owner</span> or{" "}
              <span className="font-semibold">Admin</span>. Your role:{" "}
              <span className="font-semibold">{currentOrg?.role || "unknown"}</span>.
            </p>
          </div>
        )}

        {/* Voice interviews */}
        <div className="rounded-2xl border border-emerald-500/20 bg-card/70 p-5">
          <div className="mb-3 flex items-center gap-2">
            <Mic className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-sm font-semibold">Voice interviews</h3>
            <span className="text-[11px] text-muted-foreground">OpenAI, Gemini and a voice-ready Custom model only</span>
          </div>

          {voiceWarning && (
            <div
              role="alert"
              className="mb-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="flex-1">{voiceWarning}</p>
              <button type="button" onClick={() => setVoiceWarning(null)} aria-label="Dismiss" className="shrink-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <SortableList
            items={voiceList}
            getKey={(pid) => `voice-${pid}`}
            disabled={!canEdit || busy}
            onReorder={(next) => setRouting((prev) => ({ ...prev, voice: next }))}
          >
            {(pid, index, handle) => {
              const Logo = providerMeta[pid]?.logo;
              return (
                <div
                  className={cn(
                    "flex items-center gap-2 rounded-lg border bg-card px-2 py-1.5 text-sm",
                    index === 0 && "border-emerald-500/40 bg-emerald-500/5",
                  )}
                >
                  {handle ?? <span className="h-8 w-8 shrink-0" />}
                  {Logo ? <Logo className="h-4 w-4 shrink-0" /> : null}
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {PROVIDER_SHORT[pid] ?? pid}
                    {!isConfigured(pid) && (
                      <span className="ml-2 text-[10px] font-normal text-amber-600 dark:text-amber-400">no key yet</span>
                    )}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] font-normal",
                      index === 0
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground",
                    )}
                  >
                    {index === 0 ? "Primary" : `Backup ${index}`}
                  </Badge>
                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        disabled={busy || index === 0}
                        aria-label="Move up (make higher priority)"
                        onClick={() => movePriority("voice", index, -1)}
                      >
                        <ChevronUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        disabled={busy || index >= voiceList.length - 1}
                        aria-label="Move down (make backup)"
                        onClick={() => movePriority("voice", index, 1)}
                      >
                        <ChevronDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${PROVIDER_SHORT[pid]} from voice`}
                        disabled={busy}
                        onClick={() =>
                          setRouting((prev) => ({ ...prev, voice: (prev.voice ?? []).filter((x) => x !== pid) }))
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            }}
          </SortableList>
          {voiceList.length === 0 && (
            <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
              No voice provider selected — add one below.
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">Add:</span>
            {PROVIDERS.filter((p) => !voiceList.includes(p.id)).map((p) => {
              const blocked = !!voiceBlockedReason(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={!canEdit || busy}
                  onClick={() => addToVoice(p.id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    !canEdit || busy ? "cursor-not-allowed opacity-50" : "",
                    blocked
                      ? "border-dashed text-muted-foreground hover:border-destructive/50 hover:text-destructive"
                      : "hover:bg-muted",
                  )}
                >
                  {blocked ? <MicOff className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  {PROVIDER_SHORT[p.id]}
                </button>
              );
            })}
            {PROVIDERS.every((p) => voiceList.includes(p.id)) && (
              <span className="text-[11px] text-muted-foreground">All providers already listed</span>
            )}
          </div>
        </div>

        {/* Text tasks */}
        <div className="grid gap-4 md:grid-cols-2">
          {Object.entries(TEXT_TASKS).map(([task, meta]) => {
            const list = routing[task] ?? [];
            const sttOnly = task === "round2_transcript";
            const addable = PROVIDERS.filter((p) => !list.includes(p.id));
            return (
              <div key={task} className="rounded-xl border bg-card/60 p-3">
                <div className="mb-2 flex items-center gap-2">
                  <Type className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  <div>
                    <div className="text-sm font-medium">{meta.title}</div>
                    <div className="text-[11px] text-muted-foreground">{meta.hint}</div>
                  </div>
                </div>
                <SortableList
                  items={list}
                  getKey={(pid) => `${task}-${pid}`}
                  disabled={!canEdit || busy}
                  onReorder={(next) => setRouting((prev) => ({ ...prev, [task]: next }))}
                >
                  {(pid, index, handle) => {
                    const Logo = providerMeta[pid]?.logo;
                    return (
                      <div
                        className={cn(
                          "flex items-center gap-2 rounded-lg border bg-card px-2 py-1.5 text-sm",
                          index === 0 && "border-emerald-500/40 bg-emerald-500/5",
                        )}
                      >
                        {handle ?? <span className="h-8 w-8 shrink-0" />}
                        {Logo ? <Logo className="h-4 w-4 shrink-0" /> : null}
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {PROVIDER_SHORT[pid] ?? pid}
                          {!isConfigured(pid) && (
                            <span className="ml-2 text-[10px] font-normal text-amber-600 dark:text-amber-400">
                              no key yet
                            </span>
                          )}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] font-normal",
                            index === 0
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                              : "text-muted-foreground",
                          )}
                        >
                          {index === 0 ? "Primary" : `Backup ${index}`}
                        </Badge>
                        {canEdit && (
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              disabled={busy || index === 0}
                              aria-label="Move up (make higher priority)"
                              onClick={() => movePriority(task, index, -1)}
                            >
                              <ChevronUp className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              disabled={busy || index >= list.length - 1}
                              aria-label="Move down (make backup)"
                              onClick={() => movePriority(task, index, 1)}
                            >
                              <ChevronDown className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              aria-label={`Remove ${PROVIDER_SHORT[pid]} from ${meta.title}`}
                              disabled={busy}
                              onClick={() =>
                                setRouting((prev) => ({
                                  ...prev,
                                  [task]: (prev[task] ?? []).filter((x) => x !== pid),
                                }))
                              }
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  }}
                </SortableList>
                {list.length === 0 && (
                  <p className="rounded-lg border border-dashed p-2 text-center text-[11px] text-muted-foreground">
                    Empty — add a provider below (platform defaults apply until you save).
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground">Add:</span>
                  {addable.length === 0 ? (
                    <span className="text-[11px] text-muted-foreground">All allowed providers listed</span>
                  ) : (
                    addable.map((p) => {
                      const blocked = sttOnly ? !!sttBlockedReason(p.id) : false;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={!canEdit || busy}
                          onClick={() => {
                            if (sttOnly) {
                              const reason = sttBlockedReason(p.id);
                              if (reason) {
                                toast({ title: "Can't use for transcript", description: reason, variant: "destructive" });
                                return;
                              }
                            }
                            setRouting((prev) => ({
                              ...prev,
                              [task]: [...(prev[task] ?? []), p.id],
                            }));
                          }}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                            (!canEdit || busy) && "cursor-not-allowed opacity-50",
                            blocked
                              ? "border-dashed text-muted-foreground hover:border-destructive/50 hover:text-destructive"
                              : "hover:bg-muted",
                          )}
                        >
                          {blocked ? <MicOff className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                          {PROVIDER_SHORT[p.id]}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
