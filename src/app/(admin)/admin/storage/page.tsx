"use client";

import { useMemo, useState } from "react";
import { ConfirmAction } from "@/components/admin/confirm-action";
import { SessionMediaCard } from "@/components/admin/session-media-card";
import {
  adminFileStreamUrl,
  type MediaFileRecord,
  type SessionMediaGroup,
} from "@/lib/admin-media";
import {
  EmptyState,
  PageHeader,
  Panel,
  StatCard,
  TacticalButton,
} from "@/components/admin/admin-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  CapacityOverview,
  UsageBreakdown,
} from "@/components/admin/storage-usage-panel";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Building2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderSync,
  HardDrive,
  Image as ImageIcon,
  Layers,
  List,
  Mic,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";

type Scope = "all" | "organizations" | "projects";
type CategoryFilter = "all" | "recordings" | "screenshots" | "resumes" | "raw";
type ExplorerMode = "sessions" | "folder_tree" | "candidate_dossiers" | "flat_table";
type HealthFilter = "all" | "orphans" | "redundant";

type PendingDeleteAction =
  | { kind: "single"; item: MediaFileRecord }
  | { kind: "bulk"; keys: string[] }
  | { kind: "session_audio"; group: SessionMediaGroup }
  | { kind: "session_all"; group: SessionMediaGroup };

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || isNaN(bytes)) return "—";
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(dateStr?: string): string {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateStr;
  }
}

export default function AdminStoragePage() {
  const { toast } = useToast();

  // Navigation tab: Explorer (browse assets) vs Retention (prune files)
  const [activeTab, setActiveTab] = useState<"explorer" | "usage" | "retention">("explorer");

  // Explorer visualization mode: sessions (default), folder_tree, candidate_dossiers, flat_table
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>("sessions");
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");

  // Directory drill-down state
  const [selectedCandidateKey, setSelectedCandidateKey] = useState<string | null>(null);

  // Flat-table pagination & bulk selection
  const FLAT_PAGE_SIZE = 50;
  const [flatPage, setFlatPage] = useState(0);
  const [selectedFileKeys, setSelectedFileKeys] = useState<string[]>([]);
  const [sessionPage, setSessionPage] = useState(0);
  const SESSION_PAGE_SIZE = 20;

  // Confirmation dialogs for file / session / redundant-part deletion
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteAction | null>(null);
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);

  // Telemetry queries
  const statsQuery = trpc.platform.storageStats.useQuery(undefined, {
    staleTime: 30_000,
  });

  // Real occupied / remaining space and per-org / per-candidate breakdown
  const usageQuery = trpc.platform.storageUsage.useQuery(undefined, {
    staleTime: 30_000,
  });

  // Storage index for org and project dropdowns
  const index = trpc.platform.storageIndex.useQuery(undefined, {
    staleTime: 60_000,
  });

  // Explorer filters & search
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Media Inspection Modal / Lightbox
  const [activePreview, setActivePreview] = useState<MediaFileRecord | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Retention tab state
  const [scope, setScope] = useState<Scope>("organizations");
  const [orgIds, setOrgIds] = useState<string[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Fetch stored files with current filters
  const filesQuery = trpc.platform.storedFiles.useQuery(
    {
      category,
      organizationId: selectedOrgId || undefined,
      projectId: selectedProjectId || undefined,
      search: searchQuery || undefined,
      limit: FLAT_PAGE_SIZE,
      offset: flatPage * FLAT_PAGE_SIZE,
    },
    {
      staleTime: 20_000,
      keepPreviousData: true,
    },
  );

  // Live dry-run preview when admin opens "Clean up redundant parts" confirmation
  const redundantPreview = trpc.platform.redundantPartsPreview.useQuery(
    {
      organizationId: selectedOrgId || undefined,
      projectId: selectedProjectId || undefined,
    },
    {
      enabled: cleanupDialogOpen,
      staleTime: 5_000,
    },
  );

  const refetchAll = () => {
    filesQuery.refetch();
    statsQuery.refetch();
    usageQuery.refetch();
  };

  // Single / bulk file delete mutation
  const deleteFilesMutation = trpc.platform.deleteStoredFilesByKeys.useMutation({
    onSuccess: (res) => {
      toast({
        title: "Files deleted",
        description: `Removed ${res.deleted} file${res.deleted === 1 ? "" : "s"} (${formatBytes(res.freedBytes)} freed).`,
      });
      setPendingDelete(null);
      setSelectedFileKeys([]);
      refetchAll();
    },
    onError: (err) => {
      toast({
        title: "Could not delete files",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  // Session media delete mutation (audio only or all session files)
  const deleteSessionMutation = trpc.platform.deleteSessionMedia.useMutation({
    onSuccess: (res) => {
      toast({
        title: "Session media deleted",
        description: `Removed ${res.deleted} file${res.deleted === 1 ? "" : "s"} (${formatBytes(res.freedBytes)} freed). Scores and transcripts were preserved.`,
      });
      setPendingDelete(null);
      refetchAll();
    },
    onError: (err) => {
      toast({
        title: "Could not delete session media",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  // Cleanup redundant parts mutation (only parts where a complete assembled recording exists)
  const cleanupRedundantMutation = trpc.platform.cleanupRedundantParts.useMutation({
    onSuccess: (res) => {
      toast({
        title: res.deleted === 0 ? "No redundant parts to remove" : "Redundant parts cleaned up",
        description:
          res.deleted === 0
            ? "No redundant recording chunks were found in this scope."
            : `Removed ${res.deleted} redundant part${res.deleted === 1 ? "" : "s"} (${formatBytes(res.freedBytes)} freed) across ${res.sessions} session${res.sessions === 1 ? "" : "s"}. Complete recordings were preserved.`,
      });
      setCleanupDialogOpen(false);
      refetchAll();
    },
    onError: (err) => {
      toast({
        title: "Could not clean up redundant parts",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  // Reorganize / migrate storage folders mutation
  const reorganizeMutation = trpc.platform.reorganizeStoredFiles.useMutation({
    onSuccess: (res) => {
      toast({
        title: res.migratedCount === 0 ? "Folders already clean" : "Candidate folders merged",
        description:
          res.migratedCount === 0
            ? "Every candidate already has a single folder."
            : `Moved ${res.migratedCount} file${res.migratedCount === 1 ? "" : "s"} (${formatBytes(res.bytesMoved)}) out of ${res.foldersMerged} duplicate folder${res.foldersMerged === 1 ? "" : "s"}; updated ${res.sessionsUpdated} session${res.sessionsUpdated === 1 ? "" : "s"} and ${res.candidatesUpdated} CV link${res.candidatesUpdated === 1 ? "" : "s"}.${res.failed ? ` ${res.failed} file(s) could not be moved.` : ""}`,
        variant: res.failed ? "destructive" : undefined,
      });
      filesQuery.refetch();
      statsQuery.refetch();
      usageQuery.refetch();
    },
    onError: (err) => {
      toast({
        title: "Could not reorganize folders",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const orgNameMap = useMemo(() => {
    return new Map((index.data?.organizations ?? []).map((o) => [o.id, o.name]));
  }, [index.data?.organizations]);

  // Projects filtered by selected organization
  const availableProjects = useMemo(() => {
    const all = index.data?.projects ?? [];
    if (!selectedOrgId) return all;
    return all.filter((p) => p.organizationId === selectedOrgId);
  }, [index.data?.projects, selectedOrgId]);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(text);
    setTimeout(() => setCopiedKey(null), 2000);
    toast({
      title: "Storage path copied",
      description: text,
    });
  };

  // Retention delete mutation
  const remove = trpc.platform.deleteStoredFiles.useMutation({
    onSuccess: (res) => {
      toast({
        title: "Stored files deleted",
        description: `${res.objects} file${res.objects === 1 ? "" : "s"} removed, ${formatBytes(res.bytes)} freed, from ${res.sessions} session${res.sessions === 1 ? "" : "s"}. Candidate scores were preserved.`,
      });
      setDeleteOpen(false);
      setOrgIds([]);
      setProjectIds([]);
      filesQuery.refetch();
      statsQuery.refetch();
      usageQuery.refetch();
    },
    onError: (err) =>
      toast({
        title: "Could not delete stored files",
        description: err.message,
        variant: "destructive",
      }),
  });

  const toggle = (list: string[], id: string, set: (next: string[]) => void) => {
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const selectAll = (allIds: string[], set: (next: string[]) => void) => {
    set(allIds);
  };

  const clearSelection = (set: (next: string[]) => void) => {
    set([]);
  };

  const canDelete =
    scope === "all" ||
    (scope === "organizations" && orgIds.length > 0) ||
    (scope === "projects" && projectIds.length > 0);

  // How much space the current selection will free (shown before confirming)
  const previewInput = {
    scope,
    organizationIds: scope === "organizations" ? orgIds : undefined,
    projectIds: scope === "projects" ? projectIds : undefined,
  } as const;
  const deletePreview = trpc.platform.storageDeletePreview.useQuery(previewInput, {
    enabled: activeTab === "retention" && canDelete,
    staleTime: 10_000,
  });
  const orgSizeMap = useMemo(
    () => new Map((usageQuery.data?.organizations ?? []).map((o) => [o.id, o])),
    [usageQuery.data?.organizations],
  );
  const projectSizeMap = useMemo(() => {
    const m = new Map<string, { bytes: number; files: number }>();
    for (const o of usageQuery.data?.organizations ?? []) {
      for (const p of o.projects) m.set(p.id, p);
    }
    return m;
  }, [usageQuery.data?.organizations]);

  const allOrgIds = useMemo(
    () => (index.data?.organizations ?? []).map((o) => o.id),
    [index.data?.organizations],
  );

  const allProjIds = useMemo(
    () => (index.data?.projects ?? []).map((p) => p.id),
    [index.data?.projects],
  );

  const storageConfig = statsQuery.data?.config || filesQuery.data?.config;
  const storeName = "this server";
  const counts = filesQuery.data?.counts || {
    all: 0,
    recordings: 0,
    screenshots: 0,
    resumes: 0,
    raw: 0,
  };

  const candidateFolders = useMemo(
    () => filesQuery.data?.candidateFolders ?? [],
    [filesQuery.data?.candidateFolders],
  );
  const allSessionGroups: SessionMediaGroup[] = useMemo(
    () => filesQuery.data?.sessionGroups ?? [],
    [filesQuery.data?.sessionGroups],
  );
  const redundantSummary = filesQuery.data?.redundantSummary ?? { files: 0, bytes: 0, sessions: 0 };
  const orphanSummary = filesQuery.data?.orphanSummary ?? { groups: 0, files: 0, bytes: 0 };

  const visibleSessionGroups = useMemo(() => {
    if (healthFilter === "orphans") return allSessionGroups.filter((g) => g.orphan);
    if (healthFilter === "redundant") return allSessionGroups.filter((g) => g.redundantPartKeys.length > 0);
    return allSessionGroups;
  }, [allSessionGroups, healthFilter]);

  const totalSessionPages = Math.max(1, Math.ceil(visibleSessionGroups.length / SESSION_PAGE_SIZE));
  const pagedSessionGroups = useMemo(
    () =>
      visibleSessionGroups.slice(
        sessionPage * SESSION_PAGE_SIZE,
        (sessionPage + 1) * SESSION_PAGE_SIZE,
      ),
    [visibleSessionGroups, sessionPage],
  );

  // Currently active candidate folder in drill-down mode
  const currentCandidateFolder = useMemo(() => {
    if (!selectedCandidateKey) return null;
    return candidateFolders.find((c) => c.groupKey === selectedCandidateKey);
  }, [candidateFolders, selectedCandidateKey]);

  // Session groups belonging to the drilled-down candidate folder (ONE audio per session)
  const currentCandidateSessions = useMemo(() => {
    if (!currentCandidateFolder) return [];
    const folderSet = new Set(currentCandidateFolder.folderPaths);
    return allSessionGroups.filter(
      (g) =>
        (g.folderPrefix && folderSet.has(g.folderPrefix)) ||
        (currentCandidateFolder.candidateEmail &&
          g.candidateEmail?.toLowerCase() === currentCandidateFolder.candidateEmail.toLowerCase()),
    );
  }, [allSessionGroups, currentCandidateFolder]);

  const flatItems = useMemo(() => filesQuery.data?.items ?? [], [filesQuery.data?.items]);
  const totalFlatPages = Math.max(1, Math.ceil((filesQuery.data?.total ?? 0) / FLAT_PAGE_SIZE));
  const anyDeleteBusy =
    deleteFilesMutation.isPending ||
    deleteSessionMutation.isPending ||
    cleanupRedundantMutation.isPending;

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <PageHeader
        kicker="Server storage"
        title="Stored Files & Media Explorer"
        description={`Grouped by interview session with ONE unified audio player per session, plus folder, dossier, and flat table views on ${storeName}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {redundantSummary.files > 0 && (
              <TacticalButton
                variant="outline"
                size="sm"
                onClick={() => setCleanupDialogOpen(true)}
                className="gap-1.5 text-xs h-8 border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                disabled={cleanupRedundantMutation.isPending}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  Clean up redundant parts ({redundantSummary.files} · {formatBytes(redundantSummary.bytes)})
                </span>
              </TacticalButton>
            )}

            <TacticalButton
              variant="outline"
              size="sm"
              onClick={() =>
                reorganizeMutation.mutate({
                  organizationId: selectedOrgId || undefined,
                  projectId: selectedProjectId || undefined,
                })
              }
              className="gap-1.5 text-xs h-8 border-primary/40 bg-primary/5 hover:bg-primary/10 text-primary"
              disabled={reorganizeMutation.isPending}
            >
              <FolderSync
                className={cn(
                  "h-3.5 w-3.5",
                  reorganizeMutation.isPending && "animate-spin text-primary",
                )}
              />
              <span>
                {reorganizeMutation.isPending
                  ? "Organizing Folders..."
                  : "Organize Folders"}
              </span>
            </TacticalButton>

            <TacticalButton
              variant="outline"
              size="sm"
              onClick={refetchAll}
              className="gap-1.5 text-xs h-8"
              disabled={filesQuery.isFetching}
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", filesQuery.isFetching && "animate-spin")}
              />
              <span>Refresh</span>
            </TacticalButton>
          </div>
        }
      />

      {(filesQuery.error || statsQuery.error || usageQuery.error) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-0.5">
            <p className="font-medium">Could not read the server storage, so files are not listed.</p>
            <p className="text-xs opacity-90">
              {(filesQuery.error ?? statsQuery.error ?? usageQuery.error)?.message}
            </p>
          </div>
        </div>
      )}

      {/* Telemetry Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          title="Storage Provider"
          value={storageConfig?.provider || "—"}
          subtitle={storageConfig ? "Files are stored on this server's disk" : "Loading…"}
          trend="Server Disk"
          trendDirection="neutral"
          icon={HardDrive}
        />
        <StatCard
          title="Candidate Audio / Video"
          value={counts.recordings}
          subtitle={`${formatBytes(filesQuery.data?.bytes.recordings)} • candidateName/recordings`}
          trend="Streamable"
          trendDirection="neutral"
          icon={Mic}
        />
        <StatCard
          title="Proctoring Images"
          value={counts.screenshots}
          subtitle={`${formatBytes(filesQuery.data?.bytes.screenshots)} • candidateName/images`}
          trend="Indexed"
          trendDirection="neutral"
          icon={ImageIcon}
        />
        <StatCard
          title="Candidate Resumes & CVs"
          value={counts.resumes}
          subtitle={`${formatBytes(filesQuery.data?.bytes.resumes)} • candidateName/CV`}
          trend="Structured"
          trendDirection="neutral"
          icon={FileText}
        />
      </div>

      <CapacityOverview
        usage={usageQuery.data}
        loading={usageQuery.isLoading}
        onQuotaSaved={() => usageQuery.refetch()}
      />

      {/* Main Mode Navigation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/60 pb-3 dark:border-white/[0.08]">
        <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-card p-1 shadow-sm dark:border-white/[0.08] dark:bg-zinc-950/60">
          <button
            type="button"
            onClick={() => {
              setActiveTab("explorer");
              setSelectedCandidateKey(null);
            }}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95",
              activeTab === "explorer"
                ? "bg-primary text-white shadow-sm dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Folderized Storage Explorer</span>
            <span className="rounded-full bg-white/20 px-1.5 py-0.2 text-[10px] font-mono">
              {candidateFolders.length} Folders
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("usage")}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95",
              activeTab === "usage"
                ? "bg-primary text-white shadow-sm dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>Usage by Org & Candidate</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("retention")}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95",
              activeTab === "retention"
                ? "bg-primary text-white shadow-sm dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Trash2 className="h-3.5 w-3.5 text-rose-400" />
            <span>Retention & Pruning</span>
          </button>
        </div>

        {activeTab === "explorer" && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/60 bg-muted/30 p-1 dark:border-white/[0.08] dark:bg-zinc-900/50">
            <button
              type="button"
              onClick={() => {
                setExplorerMode("sessions");
                setSelectedCandidateKey(null);
              }}
              title="Grouped by Interview Session (1 audio per session)"
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                explorerMode === "sessions"
                  ? "bg-background text-foreground shadow-sm dark:bg-zinc-800 font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Radio className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">By Session</span>
              <span className="rounded bg-muted px-1 font-mono text-[10px]">
                {allSessionGroups.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setExplorerMode("folder_tree");
                setSelectedCandidateKey(null);
              }}
              title="Folder Directory View"
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                explorerMode === "folder_tree"
                  ? "bg-background text-foreground shadow-sm dark:bg-zinc-800 font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Folder className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Folder Directory</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setExplorerMode("candidate_dossiers");
                setSelectedCandidateKey(null);
              }}
              title="Candidate Dossiers View"
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                explorerMode === "candidate_dossiers"
                  ? "bg-background text-foreground shadow-sm dark:bg-zinc-800 font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Candidate Dossiers</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setExplorerMode("flat_table");
                setSelectedCandidateKey(null);
              }}
              title="Flat Asset Table"
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                explorerMode === "flat_table"
                  ? "bg-background text-foreground shadow-sm dark:bg-zinc-800 font-semibold"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Flat Table</span>
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: BROWSE STORED FILES (EXPLORER) */}
      {activeTab === "explorer" && (
        <div className="space-y-4">
          {/* Scope & Search Filter Bar */}
          <div className="rounded-xl border border-border/70 bg-card p-4 shadow-sm dark:border-white/[0.08] dark:bg-zinc-950/60 space-y-3">
            {/* Category Filter Badges */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-muted-foreground mr-1 flex items-center gap-1.5">
                  <Filter className="h-3.5 w-3.5" />
                  Folder Filter:
                </span>
                {(
                  [
                    ["all", "All Files", counts.all],
                    ["recordings", "recordings/", counts.recordings],
                    ["screenshots", "images/", counts.screenshots],
                    ["resumes", "CV/", counts.resumes],
                    ["raw", "Backups & Other", counts.raw],
                  ] as const
                ).map(([catKey, label, count]) => (
                  <button
                    key={catKey}
                    type="button"
                    onClick={() => {
                      setCategory(catKey);
                      setFlatPage(0);
                      setSessionPage(0);
                      setSelectedFileKeys([]);
                    }}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95 border",
                      category === catKey
                        ? "border-primary/50 bg-primary/10 text-primary dark:bg-primary/20 dark:border-primary/60 font-bold"
                        : "border-border/60 bg-background/50 text-muted-foreground hover:text-foreground hover:bg-muted/50 dark:border-white/[0.08]",
                    )}
                  >
                    <span>{label}</span>
                    <span className="rounded-full bg-muted/60 px-1.5 py-0.2 text-[10px] font-mono text-foreground">
                      {count}
                    </span>
                  </button>
                ))}
              </div>

              {/* Health / Orphan / Redundant Filter Chips */}
              {explorerMode === "sessions" && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setHealthFilter("all");
                      setSessionPage(0);
                    }}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                      healthFilter === "all"
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border/60 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    All Sessions ({allSessionGroups.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHealthFilter("orphans");
                      setSessionPage(0);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                      healthFilter === "orphans"
                        ? "border-rose-500/50 bg-rose-500/15 text-rose-600 dark:text-rose-400"
                        : "border-border/60 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <AlertTriangle className="h-3 w-3" />
                    Orphans ({orphanSummary.groups})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHealthFilter("redundant");
                      setSessionPage(0);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                      healthFilter === "redundant"
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "border-border/60 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Layers className="h-3 w-3" />
                    Redundant parts ({redundantSummary.sessions})
                  </button>
                </div>
              )}
            </div>

            {/* Scope Filter Controls: Org, Project, and Search */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-border/40 dark:border-white/[0.05]">
              {/* Organization Selector */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Organization
                </label>
                <select
                  value={selectedOrgId}
                  onChange={(e) => {
                    setSelectedOrgId(e.target.value);
                    setSelectedProjectId("");
                    setSelectedCandidateKey(null);
                    setFlatPage(0);
                    setSessionPage(0);
                  }}
                  className="w-full rounded-lg border border-border/70 bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary dark:border-white/[0.08] dark:bg-zinc-900"
                >
                  <option value="">All Organizations (Global)</option>
                  {(index.data?.organizations ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Project Selector */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Project
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => {
                    setSelectedProjectId(e.target.value);
                    setSelectedCandidateKey(null);
                    setFlatPage(0);
                    setSessionPage(0);
                  }}
                  disabled={availableProjects.length === 0}
                  className="w-full rounded-lg border border-border/70 bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary dark:border-white/[0.08] dark:bg-zinc-900 disabled:opacity-50"
                >
                  <option value="">
                    {selectedOrgId ? "All Projects in Organization" : "All Projects"}
                  </option>
                  {availableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Search Query */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Search Candidate, Session ID, or File
                </label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSelectedCandidateKey(null);
                      setFlatPage(0);
                      setSessionPage(0);
                    }}
                    placeholder="Candidate name, email, session ID, file..."
                    className="w-full rounded-lg border border-border/70 bg-background pl-8 pr-7 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary dark:border-white/[0.08] dark:bg-zinc-900"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setFlatPage(0);
                        setSessionPage(0);
                      }}
                      className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* FOLDER DIRECTORY BREADCRUMB BAR */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground dark:border-white/[0.06] dark:bg-zinc-900/40">
            <div className="flex flex-wrap items-center gap-1.5 font-mono">
              <button
                type="button"
                onClick={() => setSelectedCandidateKey(null)}
                className="flex items-center gap-1 text-primary hover:underline font-semibold"
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>server://storage</span>
              </button>

              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" />
              <span>{explorerMode === "sessions" && !currentCandidateFolder ? "sessions" : "candidates"}</span>

              {currentCandidateFolder && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" />
                  <span className="flex items-center gap-1 text-foreground font-bold">
                    <Folder className="h-3.5 w-3.5 text-amber-500" />
                    <span>{currentCandidateFolder.candidateName}</span>
                  </span>
                </>
              )}
            </div>

            {currentCandidateFolder && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCandidateKey(null)}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to all folders</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyToClipboard(currentCandidateFolder.folderPath)}
                  className="flex items-center gap-1 rounded bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy Folder Path</span>
                </button>
              </div>
            )}
          </div>

          {/* MAIN EXPLORER DISPLAY */}
          {filesQuery.isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-44 rounded-xl border border-border/60 bg-card p-4 space-y-3 dark:border-white/[0.08]"
                >
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              ))}
            </div>
          ) : currentCandidateFolder ? (
            /* DRILLED DOWN INTO A CANDIDATE FOLDER (grouped by session — ONE audio per session) */
            <div className="space-y-4">
              {currentCandidateSessions.length === 0 ? (
                <Panel>
                  <EmptyState
                    icon={FolderOpen}
                    title="No files in this candidate folder"
                    description="No files currently match your active filters under this candidate."
                  />
                </Panel>
              ) : (
                currentCandidateSessions.map((group) => (
                  <SessionMediaCard
                    key={group.groupKey}
                    group={group}
                    onPreviewImage={(item) => setActivePreview(item)}
                    onDeleteAudio={(g) => setPendingDelete({ kind: "session_audio", group: g })}
                    onDeleteAllSession={(g) => setPendingDelete({ kind: "session_all", group: g })}
                    onDeleteSingleFile={(item) => setPendingDelete({ kind: "single", item })}
                    onCopy={copyToClipboard}
                    copiedKey={copiedKey}
                    busy={anyDeleteBusy}
                  />
                ))
              )}
            </div>
          ) : explorerMode === "sessions" ? (
            /* BY INTERVIEW SESSION (DEFAULT VIEW — NEWEST FIRST, ONE AUDIO PER SESSION) */
            visibleSessionGroups.length === 0 ? (
              <Panel>
                <EmptyState
                  icon={Radio}
                  title="No interview session media found"
                  description={
                    searchQuery || selectedOrgId || selectedProjectId || category !== "all" || healthFilter !== "all"
                      ? "Try adjusting your filters or search query."
                      : `No candidate recordings, proctoring images, or resumes are currently saved on ${storeName}.`
                  }
                  action={
                    searchQuery || selectedOrgId || selectedProjectId || category !== "all" || healthFilter !== "all" ? (
                      <TacticalButton
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setCategory("all");
                          setHealthFilter("all");
                          setSelectedOrgId("");
                          setSelectedProjectId("");
                          setSearchQuery("");
                          setSessionPage(0);
                        }}
                      >
                        Reset All Filters
                      </TacticalButton>
                    ) : undefined
                  }
                />
              </Panel>
            ) : (
              <div className="space-y-4">
                {pagedSessionGroups.map((group) => (
                  <SessionMediaCard
                    key={group.groupKey}
                    group={group}
                    onPreviewImage={(item) => setActivePreview(item)}
                    onDeleteAudio={(g) => setPendingDelete({ kind: "session_audio", group: g })}
                    onDeleteAllSession={(g) => setPendingDelete({ kind: "session_all", group: g })}
                    onDeleteSingleFile={(item) => setPendingDelete({ kind: "single", item })}
                    onCopy={copyToClipboard}
                    copiedKey={copiedKey}
                    busy={anyDeleteBusy}
                  />
                ))}

                {totalSessionPages > 1 && (
                  <div className="flex items-center justify-between rounded-xl border border-border/60 bg-card px-4 py-2.5 text-xs text-muted-foreground dark:border-white/[0.08]">
                    <span>
                      Showing {sessionPage * SESSION_PAGE_SIZE + 1}–
                      {Math.min((sessionPage + 1) * SESSION_PAGE_SIZE, visibleSessionGroups.length)} of{" "}
                      {visibleSessionGroups.length} sessions
                    </span>
                    <div className="flex items-center gap-1.5">
                      <TacticalButton
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={sessionPage === 0}
                        onClick={() => setSessionPage((p) => Math.max(0, p - 1))}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Prev</span>
                      </TacticalButton>
                      <span className="font-mono px-2">
                        {sessionPage + 1} / {totalSessionPages}
                      </span>
                      <TacticalButton
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={sessionPage + 1 >= totalSessionPages}
                        onClick={() => setSessionPage((p) => Math.min(totalSessionPages - 1, p + 1))}
                      >
                        <span>Next</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </TacticalButton>
                    </div>
                  </div>
                )}
              </div>
            )
          ) : candidateFolders.length === 0 ? (
            <Panel>
              <EmptyState
                icon={Folder}
                title="No candidate storage folders found"
                description={
                  searchQuery || selectedOrgId || selectedProjectId || category !== "all"
                    ? "Try adjusting your category, organization, or search query to find candidate folders."
                    : `No candidate recordings, proctoring images, or resumes are currently saved on ${storeName}.`
                }
                action={
                  searchQuery || selectedOrgId || selectedProjectId || category !== "all" ? (
                    <TacticalButton
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCategory("all");
                        setSelectedOrgId("");
                        setSelectedProjectId("");
                        setSearchQuery("");
                        setSelectedCandidateKey(null);
                      }}
                    >
                      Reset All Filters
                    </TacticalButton>
                  ) : undefined
                }
              />
            </Panel>
          ) : explorerMode === "folder_tree" ? (
            /* FOLDER DIRECTORY VIEW (CARDS PER CANDIDATE WITH SUBFOLDER PILLS) */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {candidateFolders.map((cand) => (
                <div
                  key={cand.groupKey}
                  className="group relative flex flex-col justify-between rounded-xl border border-border/70 bg-card p-4 shadow-sm hover:border-primary/60 transition-all duration-200 dark:border-white/[0.08] dark:bg-zinc-950/70 hover:shadow-md cursor-pointer"
                  onClick={() => setSelectedCandidateKey(cand.groupKey)}
                >
                  <div className="space-y-3">
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-500 dark:bg-amber-500/20 group-hover:bg-primary/10 group-hover:text-primary transition-colors">
                          <Folder className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold text-foreground truncate group-hover:text-primary transition-colors">
                            {cand.candidateName}
                          </h4>
                          <p className="text-[11px] text-muted-foreground truncate font-mono">
                            {cand.folderSlug}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[10px] font-semibold">
                          {cand.totalFiles} files
                        </span>
                        {cand.duplicateFolders > 0 && (
                          <span
                            className="rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 px-2 py-0.5 text-[10px] font-semibold"
                            title={cand.folderPaths.join("\n")}
                          >
                            {cand.folderPaths.length} folders — merge
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Subfolder pills inside the card */}
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCandidateKey(cand.groupKey);
                        }}
                        className="rounded-lg border border-border/60 bg-muted/30 p-2 text-center hover:border-indigo-500/50 hover:bg-indigo-500/5 transition-colors dark:border-white/[0.06]"
                      >
                        <Mic className="h-3.5 w-3.5 mx-auto text-indigo-500 mb-1" />
                        <p className="text-[10px] font-semibold text-foreground truncate">
                          recordings/
                        </p>
                        <p className="text-[10px] text-muted-foreground font-mono">
                          {cand.recordings.length} • {formatBytes(cand.recordingsBytes)}
                        </p>
                      </div>

                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCandidateKey(cand.groupKey);
                        }}
                        className="rounded-lg border border-border/60 bg-muted/30 p-2 text-center hover:border-emerald-500/50 hover:bg-emerald-500/5 transition-colors dark:border-white/[0.06]"
                      >
                        <ImageIcon className="h-3.5 w-3.5 mx-auto text-emerald-500 mb-1" />
                        <p className="text-[10px] font-semibold text-foreground truncate">
                          images/
                        </p>
                        <p className="text-[10px] text-muted-foreground font-mono">
                          {cand.images.length} • {formatBytes(cand.imagesBytes)}
                        </p>
                      </div>

                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCandidateKey(cand.groupKey);
                        }}
                        className="rounded-lg border border-border/60 bg-muted/30 p-2 text-center hover:border-blue-500/50 hover:bg-blue-500/5 transition-colors dark:border-white/[0.06]"
                      >
                        <FileText className="h-3.5 w-3.5 mx-auto text-blue-500 mb-1" />
                        <p className="text-[10px] font-semibold text-foreground truncate">
                          CV/
                        </p>
                        <p className="text-[10px] text-muted-foreground font-mono">
                          {cand.cv.length} • {formatBytes(cand.cvBytes)}
                        </p>
                      </div>
                    </div>

                    {/* Metadata Strip */}
                    <div className="pt-1 text-[11px] text-muted-foreground space-y-1">
                      {cand.projectName && (
                        <div className="flex items-center gap-1.5 truncate">
                          <FolderGit2 className="h-3 w-3 text-muted-foreground/70 shrink-0" />
                          <span className="truncate">
                            {cand.projectName}{" "}
                            {cand.organizationName ? `(${cand.organizationName})` : ""}
                          </span>
                        </div>
                      )}
                      {cand.candidateEmail && (
                        <div className="flex items-center gap-1.5 truncate">
                          <User className="h-3 w-3 text-muted-foreground/70 shrink-0" />
                          <span className="truncate">{cand.candidateEmail}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="pt-3 mt-3 border-t border-border/50 dark:border-white/[0.06] flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="font-mono text-[10px]">
                      {formatBytes(cand.totalSizeBytes)}
                    </span>
                    <span className="flex items-center gap-1 text-primary font-medium group-hover:translate-x-0.5 transition-transform">
                      <span>Open Folder</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : explorerMode === "candidate_dossiers" ? (
            /* CANDIDATE DOSSIERS (ONE AUDIO PER SESSION PER CANDIDATE) */
            <div className="space-y-4">
              {candidateFolders.map((cand) => {
                const folderSet = new Set(cand.folderPaths);
                const candSessions = allSessionGroups.filter(
                  (g) =>
                    (g.folderPrefix && folderSet.has(g.folderPrefix)) ||
                    (cand.candidateEmail &&
                      g.candidateEmail?.toLowerCase() === cand.candidateEmail.toLowerCase()),
                );
                return (
                  <div
                    key={cand.groupKey}
                    className="rounded-xl border border-border/70 bg-card p-5 shadow-sm dark:border-white/[0.08] dark:bg-zinc-950/70 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3 dark:border-white/[0.06]">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500 dark:bg-amber-500/20">
                          <Folder className="h-4 w-4" />
                        </div>
                        <div>
                          <h4 className="text-sm font-semibold text-foreground">
                            {cand.candidateName}
                          </h4>
                          <p className="text-[11px] text-muted-foreground font-mono">
                            {cand.folderPath} • {formatBytes(cand.totalSizeBytes)}
                            {cand.duplicateFolders > 0
                              ? ` • ${cand.folderPaths.length} physical folders`
                              : ""}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(cand.folderPath)}
                        className="flex items-center gap-1 rounded bg-muted/50 px-2 py-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <Copy className="h-3 w-3" />
                        <span>Copy Folder Path</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {candSessions.map((group) => (
                        <SessionMediaCard
                          key={group.groupKey}
                          group={group}
                          onPreviewImage={(item) => setActivePreview(item)}
                          onDeleteAudio={(g) => setPendingDelete({ kind: "session_audio", group: g })}
                          onDeleteAllSession={(g) => setPendingDelete({ kind: "session_all", group: g })}
                          onDeleteSingleFile={(item) => setPendingDelete({ kind: "single", item })}
                          onCopy={copyToClipboard}
                          copiedKey={copiedKey}
                          busy={anyDeleteBusy}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* FLAT TABLE VIEW WITH BULK SELECT, DELETE & PAGINATION */
            <div className="space-y-3">
              {selectedFileKeys.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs">
                  <span className="font-semibold text-rose-700 dark:text-rose-300">
                    {selectedFileKeys.length} file{selectedFileKeys.length === 1 ? "" : "s"} selected
                  </span>
                  <div className="flex items-center gap-2">
                    <TacticalButton
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => setSelectedFileKeys([])}
                    >
                      Clear selection
                    </TacticalButton>
                    <TacticalButton
                      variant="destructive"
                      size="sm"
                      className="h-7 text-xs gap-1.5"
                      disabled={anyDeleteBusy}
                      onClick={() => setPendingDelete({ kind: "bulk", keys: selectedFileKeys })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete Selected ({selectedFileKeys.length})</span>
                    </TacticalButton>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-border/70 bg-card overflow-hidden shadow-sm dark:border-white/[0.08] dark:bg-zinc-950/60">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border/60 bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider dark:border-white/[0.06] dark:bg-zinc-900/50">
                      <tr>
                        <th className="w-10 px-3 py-3">
                          <Checkbox
                            checked={
                              flatItems.length > 0 &&
                              flatItems.every((i) => selectedFileKeys.includes(i.key))
                            }
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedFileKeys(
                                  Array.from(new Set([...selectedFileKeys, ...flatItems.map((i) => i.key)])),
                                );
                              } else {
                                const pageSet = new Set(flatItems.map((i) => i.key));
                                setSelectedFileKeys((prev) => prev.filter((k) => !pageSet.has(k)));
                              }
                            }}
                            aria-label="Select all files on this page"
                          />
                        </th>
                        <th className="px-4 py-3">Asset & File Name</th>
                        <th className="px-4 py-3">Subfolder</th>
                        <th className="px-4 py-3">Candidate & Session</th>
                        <th className="px-4 py-3">Project & Org</th>
                        <th className="px-4 py-3">Size</th>
                        <th className="px-4 py-3">Created</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40 dark:divide-white/[0.04]">
                      {flatItems.map((item) => {
                        const checked = selectedFileKeys.includes(item.key);
                        return (
                          <tr
                            key={item.id}
                            className={cn(
                              "hover:bg-muted/20 dark:hover:bg-zinc-900/30 transition-colors",
                              checked && "bg-primary/[0.04]",
                            )}
                          >
                            <td className="px-3 py-3">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(c) => {
                                  if (c) setSelectedFileKeys((prev) => [...prev, item.key]);
                                  else setSelectedFileKeys((prev) => prev.filter((k) => k !== item.key));
                                }}
                                aria-label={`Select ${item.name}`}
                              />
                            </td>
                            <td className="px-4 py-3 min-w-[220px]">
                              <div className="flex items-center gap-2.5">
                                {item.category === "recording" ? (
                                  <Mic className="h-4 w-4 text-indigo-500 shrink-0" />
                                ) : item.category === "screenshot" ? (
                                  <ImageIcon className="h-4 w-4 text-emerald-500 shrink-0" />
                                ) : item.category === "resume" ? (
                                  <FileText className="h-4 w-4 text-blue-500 shrink-0" />
                                ) : (
                                  <HardDrive className="h-4 w-4 text-amber-500 shrink-0" />
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <p
                                      className="font-semibold text-foreground truncate max-w-[220px]"
                                      title={item.name}
                                    >
                                      {item.name}
                                    </p>
                                    {item.orphan ? (
                                      <span className="rounded bg-rose-500/15 px-1.5 py-0.2 text-[9px] font-bold text-rose-500 uppercase">
                                        orphan
                                      </span>
                                    ) : null}
                                    {item.redundant ? (
                                      <span className="rounded bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-bold text-amber-600 dark:text-amber-400 uppercase">
                                        redundant
                                      </span>
                                    ) : null}
                                  </div>
                                  <p
                                    className="font-mono text-[10px] text-muted-foreground truncate max-w-[240px]"
                                    title={item.key}
                                  >
                                    {item.key}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px]">
                              <span className="rounded bg-muted/60 px-1.5 py-0.5 text-[10px] text-foreground">
                                {item.category === "recording"
                                  ? "recordings/"
                                  : item.category === "screenshot"
                                    ? "images/"
                                    : item.category === "resume"
                                      ? "CV/"
                                      : "raw"}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-medium text-foreground truncate">
                                {item.candidateName || "—"}
                              </p>
                              {item.sessionId ? (
                                <p className="font-mono text-[10px] text-muted-foreground">
                                  {item.sessionId.slice(0, 8)}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3">
                              <p className="text-foreground truncate">{item.projectName || "—"}</p>
                              {item.organizationName ? (
                                <p className="text-[10px] text-muted-foreground truncate">
                                  {item.organizationName}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                              {formatBytes(item.size)}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                              {formatDate(item.createdAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="flex items-center justify-end gap-1">
                                {item.category === "screenshot" && (
                                  <TacticalButton
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setActivePreview(item)}
                                    className="h-7 px-2 text-xs"
                                    title="Inspect Image"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </TacticalButton>
                                )}
                                <TacticalButton
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => copyToClipboard(item.key)}
                                  className="h-7 px-2 text-xs"
                                  title="Copy storage key"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </TacticalButton>
                                <a
                                  href={adminFileStreamUrl(item.key, { download: true, filename: item.name })}
                                  download={item.name}
                                  className="inline-flex items-center justify-center h-7 w-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                                  title="Download"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                                <button
                                  type="button"
                                  disabled={anyDeleteBusy}
                                  onClick={() => setPendingDelete({ kind: "single", item })}
                                  className="inline-flex items-center justify-center h-7 w-7 rounded-md text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors disabled:opacity-50"
                                  title="Delete file"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {totalFlatPages > 1 && (
                  <div className="flex items-center justify-between border-t border-border/50 px-4 py-2.5 text-xs text-muted-foreground dark:border-white/[0.06]">
                    <span>
                      Showing {flatPage * FLAT_PAGE_SIZE + 1}–
                      {Math.min((flatPage + 1) * FLAT_PAGE_SIZE, filesQuery.data?.total ?? 0)} of{" "}
                      {filesQuery.data?.total ?? 0} files
                    </span>
                    <div className="flex items-center gap-1.5">
                      <TacticalButton
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={flatPage === 0}
                        onClick={() => setFlatPage((p) => Math.max(0, p - 1))}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Prev</span>
                      </TacticalButton>
                      <span className="font-mono px-2">
                        {flatPage + 1} / {totalFlatPages}
                      </span>
                      <TacticalButton
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={flatPage + 1 >= totalFlatPages}
                        onClick={() => setFlatPage((p) => Math.min(totalFlatPages - 1, p + 1))}
                      >
                        <span>Next</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </TacticalButton>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: USAGE BREAKDOWN */}
      {activeTab === "usage" && (
        <UsageBreakdown usage={usageQuery.data} loading={usageQuery.isLoading} />
      )}

      {/* TAB 3: RETENTION & PRUNING */}
      {activeTab === "retention" && (
        <div className="space-y-6">
          {/* Scope Selector */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card p-1.5 shadow-sm dark:border-white/[0.08] dark:bg-zinc-950/60 w-fit">
            {(
              [
                ["organizations", "Target Organizations", Building2],
                ["projects", "Target Projects", FolderGit2],
                ["all", "All Organizations (Global)", HardDrive],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                onClick={() => setScope(value)}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95",
                  scope === value
                    ? "bg-primary text-white shadow-sm dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Selection Panel */}
          <Panel
            kicker="Pruning Scope"
            title={
              scope === "organizations"
                ? "Select Organizations to Purge"
                : scope === "projects"
                  ? "Select Specific Projects to Purge"
                  : "Global Instance Purge"
            }
            description={
              scope === "organizations"
                ? `${orgIds.length} of ${allOrgIds.length} organizations selected`
                : scope === "projects"
                  ? `${projectIds.length} of ${allProjIds.length} projects selected`
                  : "Warning: Will purge all media files across all organizations on this server instance."
            }
            actions={
              scope === "organizations" && allOrgIds.length > 0 ? (
                <div className="flex items-center gap-2">
                  <TacticalButton
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      orgIds.length === allOrgIds.length
                        ? clearSelection(setOrgIds)
                        : selectAll(allOrgIds, setOrgIds)
                    }
                  >
                    {orgIds.length === allOrgIds.length ? "Deselect All" : "Select All"}
                  </TacticalButton>
                </div>
              ) : scope === "projects" && allProjIds.length > 0 ? (
                <div className="flex items-center gap-2">
                  <TacticalButton
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      projectIds.length === allProjIds.length
                        ? clearSelection(setProjectIds)
                        : selectAll(allProjIds, setProjectIds)
                    }
                  >
                    {projectIds.length === allProjIds.length ? "Deselect All" : "Select All"}
                  </TacticalButton>
                </div>
              ) : null
            }
          >
            {index.isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full rounded-lg" />
                ))}
              </div>
            ) : scope === "organizations" ? (
              (index.data?.organizations ?? []).length === 0 ? (
                <EmptyState
                  icon={Building2}
                  title="No organizations with stored files"
                  description="No tenant media files are currently tracked in the storage registry."
                />
              ) : (
                <ul className="divide-y divide-border/50 rounded-lg border border-border/60 overflow-hidden dark:divide-white/[0.05] dark:border-white/[0.06]">
                  {(index.data?.organizations ?? []).map((org) => {
                    const selected = orgIds.includes(org.id);
                    return (
                      <li
                        key={org.id}
                        onClick={() => toggle(orgIds, org.id, setOrgIds)}
                        className={cn(
                          "flex items-center gap-3.5 p-3.5 text-xs transition-colors cursor-pointer select-none",
                          selected
                            ? "bg-primary/[0.06] dark:bg-primary/[0.1]"
                            : "hover:bg-muted/30 dark:hover:bg-zinc-900/40",
                        )}
                      >
                        <Checkbox
                          checked={selected}
                          onCheckedChange={() => toggle(orgIds, org.id, setOrgIds)}
                          aria-label={org.name}
                          className="data-[state=checked]:bg-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="font-heading font-semibold text-foreground text-sm">
                            {org.name}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {orgSizeMap.get(org.id)?.files ?? 0} files •{" "}
                          <b className="text-foreground">
                            {formatBytes(orgSizeMap.get(org.id)?.bytes ?? 0)}
                          </b>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : scope === "projects" ? (
              (index.data?.projects ?? []).length === 0 ? (
                <EmptyState
                  icon={FolderGit2}
                  title="No projects with stored files"
                  description="No project files found in the storage catalog."
                />
              ) : (
                <ul className="divide-y divide-border/50 rounded-lg border border-border/60 overflow-hidden dark:divide-white/[0.05] dark:border-white/[0.06]">
                  {(index.data?.projects ?? []).map((project) => {
                    const selected = projectIds.includes(project.id);
                    return (
                      <li
                        key={project.id}
                        onClick={() => toggle(projectIds, project.id, setProjectIds)}
                        className={cn(
                          "flex items-center gap-3.5 p-3.5 text-xs transition-colors cursor-pointer select-none",
                          selected
                            ? "bg-primary/[0.06] dark:bg-primary/[0.1]"
                            : "hover:bg-muted/30 dark:hover:bg-zinc-900/40",
                        )}
                      >
                        <Checkbox
                          checked={selected}
                          onCheckedChange={() => toggle(projectIds, project.id, setProjectIds)}
                          aria-label={project.name}
                          className="data-[state=checked]:bg-primary"
                        />
                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                          <span className="font-heading font-semibold text-foreground text-sm">
                            {project.name}
                          </span>
                          <span className="text-muted-foreground text-xs font-mono">
                            ({orgNameMap.get(project.organizationId) ?? "Organization"})
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {projectSizeMap.get(project.id)?.files ?? 0} files •{" "}
                          <b className="text-foreground">
                            {formatBytes(projectSizeMap.get(project.id)?.bytes ?? 0)}
                          </b>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-xs font-medium text-amber-600 dark:text-amber-400 flex items-start gap-3">
                <AlertOctagon className="h-5 w-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-sm">Global Purge Confirmation</p>
                  <p className="leading-relaxed">
                    This operation will permanently delete all raw recording assets across every single organization hosted on this ResilienceSoft Interview instance.
                  </p>
                </div>
              </div>
            )}

            {/* Delete Trigger Button */}
            <div className="pt-4 border-t border-border/50 dark:border-white/[0.06] mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {!canDelete ? (
                  "Select what to delete to see how much space will be freed."
                ) : deletePreview.isLoading ? (
                  "Calculating space to free…"
                ) : deletePreview.data ? (
                  <>
                    This will free{" "}
                    <b className="text-foreground text-sm">{formatBytes(deletePreview.data.bytes)}</b>{" "}
                    ({deletePreview.data.objects.toLocaleString()} file
                    {deletePreview.data.objects === 1 ? "" : "s"}).
                  </>
                ) : null}
              </p>
              <TacticalButton
                variant="destructive"
                disabled={!canDelete}
                onClick={() => setDeleteOpen(true)}
                className="gap-2 text-xs h-9"
              >
                <Trash2 className="h-4 w-4" />
                <span>
                  {scope === "all"
                    ? "Execute Global Purge"
                    : `Purge Stored Files (${scope === "organizations" ? orgIds.length : projectIds.length} Selected)`}
                </span>
              </TacticalButton>
            </div>
          </Panel>
        </div>
      )}

      {/* IMAGE / SCREENSHOT INSPECTION LIGHTBOX MODAL */}
      <Dialog
        open={!!activePreview}
        onOpenChange={(isOpen) => !isOpen && setActivePreview(null)}
      >
        <DialogContent className="max-w-4xl p-0 overflow-hidden border border-border/80 bg-zinc-950 text-white shadow-2xl">
          <DialogHeader className="p-4 border-b border-white/[0.08] bg-zinc-900/60">
            <div className="flex items-center justify-between">
              <div>
                <DialogTitle className="text-sm font-semibold flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-emerald-400" />
                  <span>{activePreview?.name}</span>
                </DialogTitle>
                <DialogDescription className="text-xs text-zinc-400 mt-0.5">
                  Proctoring capture for {activePreview?.candidateName || "Candidate"} (
                  {activePreview?.projectName || "Project"})
                </DialogDescription>
              </div>
              <div className="flex items-center gap-2">
                {activePreview?.key && (
                  <>
                    <a
                      href={adminFileStreamUrl(activePreview.key, {
                        download: true,
                        filename: activePreview.name,
                      })}
                      download={activePreview.name}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.05] p-1.5 text-zinc-300 hover:text-white hover:bg-white/[0.1] transition-colors"
                      title="Download image"
                    >
                      <Download className="h-4 w-4" />
                    </a>
                    <a
                      href={adminFileStreamUrl(activePreview.key)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-white/[0.1] bg-white/[0.05] p-1.5 text-zinc-300 hover:text-white hover:bg-white/[0.1] transition-colors"
                      title="Open full size"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </>
                )}
              </div>
            </div>
          </DialogHeader>

          {/* Full Image Canvas */}
          <div className="relative flex items-center justify-center bg-black/90 p-4 min-h-[360px] max-h-[70vh] overflow-auto">
            {activePreview?.signedUrl ? (
              <img
                src={activePreview.signedUrl}
                alt={activePreview.name}
                className="max-h-[65vh] w-auto max-w-full rounded-md object-contain shadow-lg"
              />
            ) : (
              <p className="text-xs text-zinc-400">Loading asset image...</p>
            )}
          </div>

          {/* Metadata Footer */}
          <div className="p-4 bg-zinc-900/80 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400">
            <div className="space-y-1 min-w-0">
              <p className="font-mono text-[11px] text-zinc-300 truncate max-w-lg">
                <span className="text-zinc-500">Folder Path: </span>
                {activePreview?.key}
              </p>
              <div className="flex items-center gap-4 text-[11px]">
                {activePreview?.candidateEmail && (
                  <span>Email: {activePreview.candidateEmail}</span>
                )}
                {activePreview?.createdAt && (
                  <span>Captured: {formatDate(activePreview.createdAt)}</span>
                )}
              </div>
            </div>

            <TacticalButton
              variant="outline"
              size="sm"
              onClick={() => copyToClipboard(activePreview?.key || "")}
              className="text-xs border-white/[0.1] bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200"
            >
              <Copy className="h-3.5 w-3.5 mr-1" />
              <span>Copy storage key</span>
            </TacticalButton>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation Modal for Pruning */}
      <ConfirmAction
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete stored media files?"
        description={
          (deletePreview.data
            ? `This will free ${formatBytes(deletePreview.data.bytes)} (${deletePreview.data.objects.toLocaleString()} files). `
            : "") +
          (scope === "all"
            ? `Every audio/video recording and file stored on ${storeName} for this instance will be permanently erased. Interview scores and transcripts remain in the database.`
            : scope === "organizations"
              ? `Files for ${orgIds.length} organization${orgIds.length === 1 ? "" : "s"} will be deleted. Transcripts and scores stay preserved.`
              : `Files for ${projectIds.length} project${projectIds.length === 1 ? "" : "s"} will be deleted. Transcripts and scores stay preserved.`)
        }
        confirmLabel="Confirm & Delete Files"
        confirmText="delete files"
        confirmPlaceholder="Type delete files"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate({
            scope,
            organizationIds: scope === "organizations" ? orgIds : undefined,
            projectIds: scope === "projects" ? projectIds : undefined,
          })
        }
      />

      {/* Confirmation Modal for Single / Bulk / Session Media Delete */}
      <ConfirmAction
        open={!!pendingDelete}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={
          pendingDelete?.kind === "single"
            ? `Delete "${pendingDelete.item.name}"?`
            : pendingDelete?.kind === "bulk"
              ? `Delete ${pendingDelete.keys.length} selected file${pendingDelete.keys.length === 1 ? "" : "s"}?`
              : pendingDelete?.kind === "session_audio"
                ? `Delete all audio for ${pendingDelete.group.candidateName}?`
                : pendingDelete?.kind === "session_all"
                  ? `Delete all ${pendingDelete.group.totalFiles} files for ${pendingDelete.group.candidateName}?`
                  : "Delete files?"
        }
        description={
          pendingDelete?.kind === "single"
            ? `This permanently deletes ${pendingDelete.item.name} (${formatBytes(pendingDelete.item.size)}) from server disk. Interview scores and transcripts stay preserved.`
            : pendingDelete?.kind === "bulk"
              ? `This permanently deletes ${pendingDelete.keys.length} selected file${pendingDelete.keys.length === 1 ? "" : "s"} from server disk and records an entry in Audit Activity.`
              : pendingDelete?.kind === "session_audio"
                ? `This permanently deletes ${pendingDelete.group.allAudioKeys.length} audio file(s) (assembled recording and recording chunks) for this session. Transcripts, scores, images, and CVs stay preserved.`
                : pendingDelete?.kind === "session_all"
                  ? `This permanently deletes all ${pendingDelete.group.totalFiles} stored files (${formatBytes(pendingDelete.group.totalSizeBytes)}) for this session, including audio, parts, images, CVs, and transcript backups. Database scores and transcripts remain intact.`
                  : ""
        }
        confirmLabel="Confirm & Delete"
        destructive
        pending={deleteFilesMutation.isPending || deleteSessionMutation.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          if (pendingDelete.kind === "single") {
            deleteFilesMutation.mutate({ keys: [pendingDelete.item.key], reason: "admin_single_delete" });
          } else if (pendingDelete.kind === "bulk") {
            deleteFilesMutation.mutate({ keys: pendingDelete.keys, reason: "admin_bulk_delete" });
          } else if (pendingDelete.kind === "session_audio") {
            deleteSessionMutation.mutate({
              sessionId: pendingDelete.group.sessionId ?? undefined,
              keys: pendingDelete.group.sessionId ? undefined : pendingDelete.group.allAudioKeys,
              scope: "audio",
            });
          } else if (pendingDelete.kind === "session_all") {
            deleteSessionMutation.mutate({
              sessionId: pendingDelete.group.sessionId ?? undefined,
              keys: pendingDelete.group.sessionId ? undefined : pendingDelete.group.allKeys,
              scope: "all",
            });
          }
        }}
      />

      {/* Confirmation Modal for Cleaning Up Redundant Recording Parts (dry-run count shown) */}
      <ConfirmAction
        open={cleanupDialogOpen}
        onOpenChange={setCleanupDialogOpen}
        title="Clean up redundant recording parts?"
        description={
          redundantPreview.isLoading
            ? "Calculating redundant chunks where a complete assembled recording already exists…"
            : redundantPreview.data && redundantPreview.data.files > 0
              ? `Dry-run found ${redundantPreview.data.files} redundant recording chunk${redundantPreview.data.files === 1 ? "" : "s"} (${formatBytes(redundantPreview.data.bytes)}) across ${redundantPreview.data.sessions} interview session${redundantPreview.data.sessions === 1 ? "" : "s"}. Only chunks that have a verified, non-empty complete assembled recording will be removed — the sole copy of any recording is NEVER deleted.`
              : "No redundant recording chunks found in this scope."
        }
        confirmLabel="Delete Redundant Parts"
        destructive
        pending={cleanupRedundantMutation.isPending || redundantPreview.isLoading}
        onConfirm={() =>
          cleanupRedundantMutation.mutate({
            organizationId: selectedOrgId || undefined,
            projectId: selectedProjectId || undefined,
          })
        }
      />
    </div>
  );
}
