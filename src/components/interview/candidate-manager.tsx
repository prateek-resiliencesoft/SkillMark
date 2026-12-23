/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { useOrg } from "@/components/org-provider";
import { RescheduleDisqualifiedButton } from "./reschedule-disqualified-dialog";
import { isOrgAdminRole } from "@/lib/disqualified-reschedule";
import { listDurationSeconds } from "@/lib/session-activity";
import { LIVE_POLL_MS } from "@/lib/live-poll";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  decisionFor,
  formatDate,
  formatDuration,
  getCandidateField,
  getSessionScore,
  getSessionStatus,
  getSourceLabel,
  getStartDate,
  getTimeRangeCutoff,
  hasResume,
  round1For,
  round2For,
  type SortDir,
  type SortKey,
  type UnifiedRow,
} from "@/lib/session-lists/interview-sessions";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { summarizeDelivery } from "@/lib/messaging/delivery-toast";
import { exportToXlsx } from "@/lib/export-xlsx";
import { isLinkExpired, needsFreshInviteLink } from "@/lib/session-link";
import { ExpiredBadge, ExtendExpiryDialog } from "@/components/candidates/extend-expiry-dialog";
import { LeftFollowupAction } from "@/components/candidates/left-followup-action";
import { ScoreWithBreakdown } from "@/components/session/score-with-breakdown";
import { trpc } from "@/lib/trpc/client";
import { StatusLegend, StatusPill } from "@/components/interview/session-status-pill";
import { cn } from "@/lib/utils";
import { DecisionCell, RoundChipsCell, SESSION_ROW_ACTIONS, SessionStatusCell } from "@/components/sessions/session-table-cells";
import { TooltipProvider } from "@/components/ui/tooltip";
import { rescheduledDisplay, round2ReportDisplay, statusColumnDisplays } from "@/lib/session-status-display";
import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    Calendar,
    CalendarClock,
    Check,
    ChevronLeft,
    ChevronRight,
    CircleDot,
    Clock,
    Download,
    FileSpreadsheet,
    FileText,
    GripVertical,
    Link as LinkIcon,
    Loader2,
    Pencil,
    Plus,
    Search,
    Send,
    Settings,
    Trash2,
    Upload,
    UserCheck,
    UserPlus,
    Users,
    X,
    RotateCcw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useColumnResize } from "@/hooks/use-column-resize";
import { CandidateDetailSheet } from "@/components/candidates/candidate-detail-sheet";
import { CandidateCreateDialog } from "./candidate-create-dialog";
import { CandidateImportDialog } from "./candidate-import-dialog";
import { ResumeImportDialog } from "./resume-import-dialog";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface CandidateManagerProps {
  interviewId: string;
  /** Kept for callers; Round 2 data now comes with each row from the server. */
  interview?: any;
  onViewSession: (sessionId: string) => void;
}


/* ------------------------------------------------------------------ */
/*  Column definitions                                                 */
/* ------------------------------------------------------------------ */

type ColumnDef = {
  key: string;
  label: string;
  sortKey?: SortKey;
  defaultVisible: boolean;
  alwaysVisible?: boolean;
};

const COLUMNS: ColumnDef[] = [
  {
    key: "name",
    label: "Name",
    sortKey: "name",
    defaultVisible: true,
    alwaysVisible: true,
  },
  { key: "email", label: "Email", sortKey: "email", defaultVisible: true },
  // Same Status / Round / Decision columns as the All Sessions table, next to the candidate.
  { key: "status", label: "Status", sortKey: "status", defaultVisible: true },
  { key: "round2", label: "Round", sortKey: "round2", defaultVisible: true },
  { key: "decision", label: "Decision", sortKey: "decision", defaultVisible: true },
  { key: "link", label: "Link expiry", sortKey: "link", defaultVisible: true },
  { key: "phone", label: "Phone", sortKey: "phone", defaultVisible: false },
  { key: "gender", label: "Gender", sortKey: "gender", defaultVisible: false },
  {
    key: "birthday",
    label: "Birthday",
    sortKey: "birthday",
    defaultVisible: false,
  },
  {
    key: "education",
    label: "Education",
    sortKey: "education",
    defaultVisible: false,
  },
  { key: "school", label: "School", sortKey: "school", defaultVisible: false },
  { key: "major", label: "Major", sortKey: "major", defaultVisible: false },
  {
    key: "gradYear",
    label: "Grad Year",
    sortKey: "gradYear",
    defaultVisible: false,
  },
  {
    key: "experience",
    label: "Experience",
    sortKey: "experience",
    defaultVisible: false,
  },
  { key: "notes", label: "Notes", sortKey: "notes", defaultVisible: false },
  { key: "score", label: "Score", sortKey: "score", defaultVisible: true },
  {
    key: "duration",
    label: "Duration",
    sortKey: "duration",
    defaultVisible: true,
  },
  {
    key: "started",
    label: "Started",
    sortKey: "started",
    defaultVisible: true,
  },
  {
    key: "finished",
    label: "Finished",
    sortKey: "finished",
    defaultVisible: true,
  },
  { key: "source", label: "Source", sortKey: "source", defaultVisible: true },
  {
    key: "created",
    label: "Created",
    sortKey: "created",
    defaultVisible: true,
  },
];

const DEFAULT_VISIBLE = new Set(
  COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key),
);

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const PAGE_SIZE_OPTIONS = [10, 20, 50];

const TIME_RANGE_OPTIONS = [
  { value: "ALL", label: "All Time" },
  { value: "1d", label: "Past 1 day" },
  { value: "3d", label: "Past 3 days" },
  { value: "7d", label: "Past 7 days" },
  { value: "14d", label: "Past 14 days" },
  { value: "30d", label: "Past 30 days" },
  { value: "90d", label: "Past 90 days" },
] as const;

const DECISION_FILTERS = [
  { value: "ALL", label: "All decisions" },
  { value: "NEEDS_REVIEW", label: "Needs review" },
  { value: "approved", label: "R1 Approved" },
  { value: "rejected", label: "R1 Rejected" },
  { value: "followup_sent", label: "R1 Follow-up sent" },
] as const;

/* ------------------------------------------------------------------ */
/*  Sortable Header                                                    */
/* ------------------------------------------------------------------ */

function SortableHead({
  colKey,
  label,
  sortKey,
  activeKey,
  direction,
  onSort,
}: {
  colKey?: string;
  label: string;
  sortKey: SortKey;
  activeKey: SortKey | null;
  direction: SortDir;
  onSort: (key: SortKey) => void;
}) {
  const isActive = activeKey === sortKey;
  return (
    <TableHead
      data-col={colKey}
      aria-sort={isActive ? (direction === "asc" ? "ascending" : "descending") : "none"}
      className="p-0 whitespace-nowrap"
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="group inline-flex h-12 w-full items-center gap-1 px-4 text-left font-medium select-none hover:text-foreground"
      >
        {label}
        {isActive ? (
          direction === "asc" ? (
            <ArrowUp className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
          )
        ) : (
          <ArrowUpDown className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-40" aria-hidden />
        )}
      </button>
    </TableHead>
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function CandidateManager({
  interviewId,
  onViewSession,
}: CandidateManagerProps) {
  const colTableRef = useRef<HTMLTableElement>(null);
  const colResize = useColumnResize(colTableRef, "interview-sessions");
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const { can: canPerm } = useOrgPermissions();
  const { currentOrg } = useOrg();
  const isOrgAdmin = isOrgAdminRole(currentOrg?.role);

  // ── State ──
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [decisionFilter, setDecisionFilter] = useState("ALL");
  const [timeRange, setTimeRange] = useState("ALL");
  const [sortKey, setSortKey] = useState<SortKey | null>("created");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [resumeImportOpen, setResumeImportOpen] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  const [detail, setDetail] = useState<{ id: string; edit: boolean } | null>(null);
  const [extendFor, setExtendFor] = useState<{ id: string; name: string | null; expiresAt: string | null } | null>(null);
  const [visibleColumns, setVisibleColumns] =
    useState<Set<string>>(DEFAULT_VISIBLE);

  const [columnOrder, setColumnOrder] = useState<string[]>(() =>
    COLUMNS.map((c) => c.key),
  );

  const toggleColumn = useCallback((key: string) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // ── Column reorder via document-level pointer tracking ──
  const [draggingCol, setDraggingCol] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const draggingColRef = useRef<string | null>(null);
  const dragOverColRef = useRef<string | null>(null);

  const handleGripPointerDown = useCallback(
    (key: string, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      draggingColRef.current = key;
      dragOverColRef.current = null;
      setDraggingCol(key);
      setDragOverCol(null);
    },
    [],
  );

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingColRef.current) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const row = el?.closest<HTMLElement>("[data-col-key]");
      const key = row?.dataset.colKey ?? null;
      if (
        key &&
        key !== draggingColRef.current &&
        key !== dragOverColRef.current
      ) {
        dragOverColRef.current = key;
        setDragOverCol(key);
      } else if (!key && dragOverColRef.current) {
        dragOverColRef.current = null;
        setDragOverCol(null);
      }
    };

    const onPointerUp = () => {
      const src = draggingColRef.current;
      const tgt = dragOverColRef.current;
      if (src && tgt && src !== tgt) {
        setColumnOrder((prev) => {
          const next = [...prev];
          const srcIdx = next.indexOf(src);
          const tgtIdx = next.indexOf(tgt);
          if (srcIdx === -1 || tgtIdx === -1) return prev;
          next.splice(srcIdx, 1);
          next.splice(tgtIdx, 0, src);
          return next;
        });
      }
      draggingColRef.current = null;
      dragOverColRef.current = null;
      setDraggingCol(null);
      setDragOverCol(null);
    };

    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const orderedColumns = useMemo(() => {
    const orderMap = new Map(columnOrder.map((key, idx) => [key, idx]));
    return [...COLUMNS].sort(
      (a, b) => (orderMap.get(a.key) ?? 0) - (orderMap.get(b.key) ?? 0),
    );
  }, [columnOrder]);

  // ── Data ──
  // Search / filters / sort / paging run on the server; the browser gets one page.
  const debouncedSearch = useDebouncedValue(searchQuery.trim(), 300);
  const since = useMemo(() => getTimeRangeCutoff(timeRange)?.toISOString() ?? null, [timeRange]);
  const listQuery = useMemo(
    () => ({
      interviewId,
      search: debouncedSearch || undefined,
      status: statusFilter,
      decision: decisionFilter,
      since,
      sortKey: sortKey ?? null,
      sortDir,
    }),
    [interviewId, debouncedSearch, statusFilter, decisionFilter, since, sortKey, sortDir],
  );
  const candidateList = trpc.candidate.list.useQuery(
    { ...listQuery, page, pageSize },
    { keepPreviousData: true, refetchInterval: (data) => (data?.hasLive ? LIVE_POLL_MS : false) },
  );
  const insights = trpc.analysis.getInterviewInsights.useQuery({ interviewId });
  // Round 2 per candidate now comes with each row from candidate.list (no extra 60s poll).

  const removeCandidatesMutation = trpc.candidate.removeMany.useMutation({
    onSuccess: () => invalidateAll(),
    onError: (err) => {
      toast({
        title: "Failed to remove sessions",
        description: err.message,
        variant: "destructive",
      });
    },
  });
  const removeSessionsMutation = trpc.session.deleteMany.useMutation({
    onSuccess: () => invalidateAll(),
    onError: (err) => {
      toast({
        title: "Failed to remove sessions",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const invalidateAll = useCallback(() => {
    utils.candidate.list.invalidate({ interviewId });
    utils.analysis.getInterviewInsights.invalidate({ interviewId });
    utils.session.listHistory.invalidate({ interviewId });
    utils.session.listByInterview.invalidate({ interviewId });
  }, [utils, interviewId]);

  const archiveMutation = trpc.session.archiveMany.useMutation({
    onSuccess: ({ archived }) => {
      invalidateAll();
      toast({
        title: `${archived} moved to History`,
        description: "Recordings and the transcript were deleted. Name and score were kept.",
      });
      setSelectedIds(new Set());
    },
    onError: (err) =>
      toast({ title: "Could not delete interview data", description: err.message, variant: "destructive" }),
  });

  const resendInviteMutation = trpc.candidate.resendInvite.useMutation({
    onSuccess: (d) => {
      invalidateAll();
      const s = summarizeDelivery(d, { verb: "resent" });
      toast({ title: s.title, description: s.description, variant: s.destructive ? "destructive" : undefined });
    },
    onError: (err) => toast({ title: "Resend failed", description: err.message, variant: "destructive" }),
  });
  const sendNewLinkMutation = trpc.candidate.sendNewLink.useMutation({
    onSuccess: (d) => {
      invalidateAll();
      const s = summarizeDelivery(d.delivery, { newLink: true });
      toast({ title: s.title, description: s.description, variant: s.destructive ? "destructive" : undefined });
    },
    onError: (err) => toast({ title: "Could not create a new link", description: err.message, variant: "destructive" }),
  });
  const deliveryOptions = trpc.candidate.deliveryOptions.useQuery({ interviewId });
  const [resendRowId, setResendRowId] = useState<string | null>(null);
  const [rowSendEmail, setRowSendEmail] = useState(true);
  const [rowSendWhatsapp, setRowSendWhatsapp] = useState(true);

  const handleCopyInviteLink = useCallback(
    (inviteToken: string) => {
      const link = `${window.location.origin}/i/invite/${inviteToken}`;
      navigator.clipboard.writeText(link);
      toast({ title: "Invite link copied!" });
    },
    [toast],
  );

  const isFiltering =
    searchQuery.trim() || statusFilter !== "ALL" || decisionFilter !== "ALL" || timeRange !== "ALL";

  // ── Current page (server-paged) ──
  const paginatedRows: UnifiedRow[] = useMemo(() => candidateList.data?.rows ?? [], [candidateList.data]);
  const totalRows = candidateList.data?.total ?? 0;
  const totalPages = candidateList.data?.pageCount ?? 1;
  const safePage = candidateList.data?.page ?? page;
  const listTruncated = !!candidateList.data?.truncated;

  // A new search / filter starts from the first page.
  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, statusFilter, decisionFilter, timeRange, pageSize]);

  // ── Sort handler ──
  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(
        key === "started" || key === "finished" || key === "created"
          ? "desc"
          : "asc",
      );
    }
    setPage(0);
  };

  // ── Multi-select ──
  const pageIds = paginatedRows.map((r) => `${r.type}-${r.id}`);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageIds.some((id) => selectedIds.has(id));

  const toggleSelect = useCallback((compositeId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(compositeId)) next.delete(compositeId);
      else next.add(compositeId);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const id of pageIds) next.delete(id);
      } else {
        for (const id of pageIds) next.add(id);
      }
      return next;
    });
  }, [allPageSelected, pageIds]);

  const isBulkDeleting =
    removeCandidatesMutation.isLoading || removeSessionsMutation.isLoading || archiveMutation.isLoading;

  const selectedSessionIds = useMemo(() => {
    const ids: string[] = [];
    for (const composite of selectedIds) {
      if (composite.startsWith("walkin-")) {
        ids.push(composite.slice("walkin-".length));
        continue;
      }
      if (composite.startsWith("candidate-")) {
        const candidateId = composite.slice("candidate-".length);
        const row = paginatedRows.find((r) => r.type === "candidate" && r.id === candidateId);
        const sessionId = row?.session?.id as string | undefined;
        if (sessionId) ids.push(sessionId);
      }
    }
    return ids;
  }, [selectedIds, paginatedRows]);

  const handleBulkDelete = useCallback(() => {
    const candidateIds = Array.from(selectedIds)
      .filter((id) => id.startsWith("candidate-"))
      .map((id) => id.replace("candidate-", ""));
    const sessionIds = Array.from(selectedIds)
      .filter((id) => id.startsWith("walkin-"))
      .map((id) => id.replace("walkin-", ""));

    let pending = 0;
    const onDone = () => {
      pending--;
      if (pending === 0) {
        toast({
          title: `${selectedIds.size} entry${selectedIds.size > 1 ? "s" : ""} removed`,
        });
        setSelectedIds(new Set());
      }
    };

    if (candidateIds.length > 0) {
      pending++;
      removeCandidatesMutation.mutate(
        { ids: candidateIds },
        { onSuccess: onDone },
      );
    }
    if (sessionIds.length > 0) {
      pending++;
      removeSessionsMutation.mutate({ ids: sessionIds }, { onSuccess: onDone });
    }
  }, [selectedIds, removeCandidatesMutation, removeSessionsMutation, toast]);

  // Clear selection when data changes
  useEffect(() => {
    setSelectedIds(new Set());
  }, [candidateList.data]);

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = useCallback(async () => {
    // Export every row that matches the filters, not just the visible page.
    setIsExporting(true);
    let processedRows: UnifiedRow[] = [];
    try {
      processedRows = (await utils.candidate.list.fetch({ ...listQuery, page: 0, pageSize: 100, all: true })).rows;
    } catch (err) {
      toast({
        title: "Export failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
      return;
    } finally {
      setIsExporting(false);
    }
    const nameCol = COLUMNS.find((c) => c.alwaysVisible)!;
    const dynCols = COLUMNS.filter(
      (c) => c !== nameCol && visibleColumns.has(c.key),
    );
    const exportCols = [nameCol, ...dynCols];

    const rows = processedRows.map((row) => {
      const c = getCandidateField(row);
      const status = getSessionStatus(row);
      const session = row.session;
      const hasSession = !!session && status !== "Not Started";
      const record: Record<string, string | number | null> = {};
      for (const col of exportCols) {
        switch (col.key) {
          case "name":
            record[col.label] = row.name || "";
            break;
          case "email":
            record[col.label] = row.email || "";
            break;
          case "phone":
            record[col.label] = c?.phone || "";
            break;
          case "gender":
            record[col.label] = c?.gender || "";
            break;
          case "birthday":
            record[col.label] = c?.birthday || "";
            break;
          case "education":
            record[col.label] = c?.education || "";
            break;
          case "school":
            record[col.label] = c?.school || "";
            break;
          case "major":
            record[col.label] = c?.major || "";
            break;
          case "gradYear":
            record[col.label] = c?.graduationYear ?? "";
            break;
          case "experience":
            record[col.label] = c?.workExperience || "";
            break;
          case "notes":
            record[col.label] = c?.notes || "";
            break;
          case "created":
            record[col.label] = c?.createdAt ? formatDate(c.createdAt) : "";
            break;
          case "score": {
            const sv = getSessionScore(row);
            record[col.label] = sv !== null ? Number(sv.toFixed(1)) : "";
            break;
          }
          case "duration":
            record[col.label] = hasSession
              ? formatDuration(listDurationSeconds(session))
              : "";
            break;
          case "started":
            record[col.label] = hasSession ? formatDate(getStartDate(row)) : "";
            break;
          case "finished":
            record[col.label] =
              hasSession && session.completedAt
                ? formatDate(session.completedAt)
                : "";
            break;
          case "source":
            record[col.label] = getSourceLabel(row);
            break;
          case "status":
            record[col.label] = round1For(row).label;
            break;
          case "decision":
            record[col.label] = decisionFor(row)?.label ?? "";
            break;
          case "round2": {
            const r2 = round2For(row);
            const rep = row.type === "candidate" ? round2ReportDisplay(row.round2) : null;
            record[col.label] = [r2?.label, rep?.label].filter(Boolean).join(" · ");
            break;
          }
          case "link": {
            const exp = row.type === "candidate" ? row.expiresAt : null;
            record[col.label] = exp
              ? (isLinkExpired({ session: row.session, expiresAt: exp })
                  ? `Expired ${formatDate(exp)}`
                  : formatDate(exp))
              : "";
            break;
          }
        }
      }
      return record;
    });
    exportToXlsx(rows, `candidates-${new Date().toISOString().slice(0, 10)}`);
  }, [listQuery, visibleColumns, toast, utils]);

  // ── Stats ──
  const totalCandidates = candidateList.data?.scopeTotal ?? 0;
  const completedCount = candidateList.data?.completedCount ?? 0;

  return (
    <div className="space-y-6">
      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="flex items-center gap-4 p-6">
            <Users className="h-8 w-8 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Total Sessions</p>
              <p className="text-2xl font-bold">{totalCandidates}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-6">
            <UserCheck className="h-8 w-8 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Completed</p>
              <p className="text-2xl font-bold">{completedCount}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-6">
            <Clock className="h-8 w-8 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Avg Duration</p>
              <p className="text-2xl font-bold">
                {insights.data?.avgDurationSeconds
                  ? `${Math.round(insights.data.avgDurationSeconds / 60)}m`
                  : "N/A"}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters toolbar — matching sessions table layout */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by name or email..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(0);
            }}
            className="pl-9"
          />
        </div>

        <Select
          value={timeRange}
          onValueChange={(v) => {
            setTimeRange(v);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-[160px]">
            <Calendar className="mr-2 h-4 w-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIME_RANGE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-[160px]">
            <CircleDot className="mr-2 h-4 w-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Round 1: all</SelectItem>
            <SelectItem value="COMPLETED">Completed</SelectItem>
            <SelectItem value="IN_PROGRESS">In Progress</SelectItem>
            <SelectItem value="DISQUALIFIED">Disqualified</SelectItem>
            <SelectItem value="NOT_STARTED">Not Started</SelectItem>
            <SelectItem value="EXPIRED">Link Expired</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={decisionFilter}
          onValueChange={(v) => {
            setDecisionFilter(v);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-[170px]" aria-label="Filter by decision">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DECISION_FILTERS.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <StatusLegend />

        <Button
          variant="outline"
          onClick={() => void handleExport()}
          disabled={totalRows === 0 || isExporting}
        >
          {isExporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          Export
        </Button>

        {/* Bulk actions / Import+Add */}
        {selectedIds.size > 0 ? (
          <>
            {canPerm("sessions.delete", false) && (<Button
              variant="outline"
              onClick={() => setConfirmArchive(true)}
              disabled={isBulkDeleting || selectedSessionIds.length === 0}
            >
              {archiveMutation.isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              Delete data ({selectedSessionIds.length})
            </Button>)}
            {canPerm("candidates.delete", false) && (<Button
              variant="destructive"
              onClick={() => setConfirmDelete(true)}
              disabled={isBulkDeleting}
            >
              {isBulkDeleting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              Delete ({selectedIds.size})
            </Button>)}
            <Button variant="outline" onClick={() => setSelectedIds(new Set())}>
              <X className="mr-1 h-4 w-4" />
              Cancel
            </Button>
          </>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button data-tour="add-session">
                <Plus className="mr-2 h-4 w-4" />
                Add
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                data-tour="create-individually"
                onClick={() => setCreateOpen(true)}
              >
                <UserPlus className="mr-2 h-4 w-4" />
                Create individually
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setImportOpen(true)}>
                <FileSpreadsheet className="mr-2 h-4 w-4" />
                Import by Excel
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setResumeImportOpen(true)}>
                <FileText className="mr-2 h-4 w-4" />
                Import by resumes
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setBulkUploadOpen(true)}>
                <Upload className="mr-2 h-4 w-4" />
                Bulk upload
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {listTruncated && (
        <p className="text-sm text-amber-600" role="status">
          This interview has more sessions than one list can scan — only the newest 5,000 are searched. Use filters to narrow it down.
        </p>
      )}

      {/* Table */}
      <div className="rounded-lg border">
        {candidateList.isLoading ? (
          <div className="flex items-center justify-center p-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : candidateList.isError ? (
          <div className="flex flex-col items-center gap-3 py-8 text-sm" role="alert">
            <p className="text-destructive">Couldn&apos;t load sessions: {candidateList.error?.message}</p>
            <Button variant="outline" size="sm" onClick={() => void candidateList.refetch()}>
              Retry
            </Button>
          </div>
        ) : paginatedRows.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">
            {isFiltering
              ? "No sessions match your filters."
              : "No sessions yet. Add sessions individually or import them in bulk."}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto code-scrollbar">
              <TooltipProvider delayDuration={150}>
              <Table ref={colTableRef} className="border-collapse">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {/* Frozen left: checkbox + name (single cell to avoid gap) */}
                    <TableHead data-col="__name" className="sticky left-0 z-20 min-w-[180px] bg-background shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                      <div className="flex items-center gap-3">
                        <Checkbox
                          checked={
                            allPageSelected
                              ? true
                              : somePageSelected
                                ? "indeterminate"
                                : false
                          }
                          onCheckedChange={toggleSelectAll}
                        />
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 select-none whitespace-nowrap hover:text-foreground"
                          onClick={() => handleSort("name")}
                        >
                          Name
                          {sortKey === "name" ? (
                            sortDir === "asc" ? (
                              <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                            )
                          ) : (
                            <ArrowUpDown
                              className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-40"
                              aria-hidden
                            />
                          )}
                        </button>
                      </div>
                    </TableHead>
                    {/* Dynamic columns (skip name — it's frozen) */}
                    {orderedColumns
                      .filter(
                        (col) =>
                          col.key !== "name" && visibleColumns.has(col.key),
                      )
                      .map((col) =>
                        col.sortKey ? (
                          <SortableHead
                            key={col.key}
                            colKey={col.key}
                            label={col.label}
                            sortKey={col.sortKey}
                            activeKey={sortKey}
                            direction={sortDir}
                            onSort={handleSort}
                          />
                        ) : (
                          <TableHead
                            key={col.key}
                            className="whitespace-nowrap"
                          >
                            {col.label}
                          </TableHead>
                        ),
                      )}
                    {/* Frozen right: gear icon */}
                    <TableHead data-col="__settings" data-col-fixed className="sticky right-0 z-20 w-10 bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Column settings"
                          >
                            <Settings className="h-4 w-4 text-muted-foreground" aria-hidden />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-48 p-1">
                          <div className="max-h-[320px] overflow-y-auto code-scrollbar">
                            {orderedColumns
                              .filter((col) => !col.alwaysVisible)
                              .map((col) => (
                                <div
                                  key={col.key}
                                  data-col-key={col.key}
                                  className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors ${
                                    draggingCol === col.key
                                      ? "bg-accent/80 opacity-50"
                                      : dragOverCol === col.key
                                        ? "border-t-2 border-primary bg-primary/5"
                                        : "hover:bg-accent hover:text-accent-foreground"
                                  }`}
                                >
                                  <GripVertical
                                    className="h-3.5 w-3.5 shrink-0 cursor-grab touch-none text-muted-foreground/50 active:cursor-grabbing"
                                    onPointerDown={(e) =>
                                      handleGripPointerDown(col.key, e)
                                    }
                                  />
                                  <span
                                    className="flex-1 cursor-pointer select-none text-left"
                                    onClick={() => {
                                      if (!draggingCol) toggleColumn(col.key);
                                    }}
                                  >
                                    {col.label}
                                  </span>
                                  {visibleColumns.has(col.key) && (
                                    <Check className="h-4 w-4 shrink-0 text-primary" />
                                  )}
                                </div>
                              ))}
                          </div>
                          <div className="mt-1 border-t pt-1">
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
                              disabled={!colResize.isCustom}
                              onClick={colResize.reset}
                              title="Drag a column edge in the header to resize it"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                              Reset column widths
                            </button>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedRows.map((row) => {
                    const status = getSessionStatus(row);
                    const session = row.session;
                    const hasSession = !!session && status !== "Not Started";
                    const compositeId = `${row.type}-${row.id}`;
                    const c = getCandidateField(row);

                    const cellValues: Record<string, JSX.Element | string> = {
                      email: (
                        <span className="text-muted-foreground">
                          {row.email || "-"}
                        </span>
                      ),
                      phone: (
                        <span className="whitespace-nowrap text-muted-foreground">
                          {c?.phone || "-"}
                        </span>
                      ),
                      gender: (
                        <span className="text-muted-foreground">
                          {c?.gender || "-"}
                        </span>
                      ),
                      birthday: (
                        <span className="text-muted-foreground">
                          {c?.birthday || "-"}
                        </span>
                      ),
                      education: (
                        <span className="text-muted-foreground">
                          {c?.education || "-"}
                        </span>
                      ),
                      school: (
                        <span className="max-w-[200px] truncate text-muted-foreground">
                          {c?.school || "-"}
                        </span>
                      ),
                      major: (
                        <span className="max-w-[160px] truncate text-muted-foreground">
                          {c?.major || "-"}
                        </span>
                      ),
                      gradYear: (
                        <span className="text-muted-foreground">
                          {c?.graduationYear || "-"}
                        </span>
                      ),
                      experience: (
                        <span className="text-muted-foreground">
                          {c?.workExperience || "-"}
                        </span>
                      ),
                      notes: (
                        <span
                          className="block max-w-[200px] truncate text-muted-foreground"
                          title={c?.notes || undefined}
                        >
                          {c?.notes || "-"}
                        </span>
                      ),
                      created: (
                        <span className="whitespace-nowrap">
                          {c?.createdAt ? formatDate(c.createdAt) : "-"}
                        </span>
                      ),
                      score: (
                        <ScoreWithBreakdown insights={session?.insights} />
                      ),
                      duration: hasSession
                        ? formatDuration(listDurationSeconds(session))
                        : "-",
                      started: (
                        <span className="whitespace-nowrap">
                          {hasSession ? formatDate(getStartDate(row)) : "-"}
                        </span>
                      ),
                      finished: (
                        <span className="whitespace-nowrap">
                          {hasSession && session.completedAt
                            ? formatDate(session.completedAt)
                            : "-"}
                        </span>
                      ),
                      source: (() => {
                        const src = getSourceLabel(row);
                        if (src === "Walk-in") {
                          return (
                            <Badge variant="secondary" className="whitespace-nowrap text-xs">
                              Walk-in
                            </Badge>
                          );
                        }
                        if (src === "Form") {
                          return (
                            <Badge
                              variant="outline"
                              className="whitespace-nowrap border-transparent bg-sky-500/10 text-xs text-sky-700 dark:text-sky-300"
                            >
                              Form
                            </Badge>
                          );
                        }
                        return (
                          <Badge
                            variant="outline"
                            className="whitespace-nowrap border-transparent bg-primary/5 text-xs text-primary"
                          >
                            Invited
                          </Badge>
                        );
                      })(),
                      status: (() => {
                        const r2Meta = row.type === "candidate" ? row.round2 ?? null : null;
                        const linkExpired = row.type === "candidate" && isLinkExpired({ session: row.session, expiresAt: row.expiresAt });
                        const approved = row.type === "candidate" && row.decisionStatus === "approved";
                        const { r1, r2 } = statusColumnDisplays(row.session, r2Meta, {
                          approved,
                          linkExpired,
                          includeR2: row.type === "candidate",
                        });
                        const report = r2Meta ? round2ReportDisplay(r2Meta) : null;
                        const attempt = r2Meta ? rescheduledDisplay(r2Meta) : null;
                        return (
                          <SessionStatusCell r1={r1} r2={r2}>
                            {report || attempt ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {report ? <StatusPill status={report} className="px-1.5 py-0 text-[10px]" /> : null}
                                {attempt ? <StatusPill status={attempt} className="px-1.5 py-0 text-[10px]" /> : null}
                              </div>
                            ) : null}
                            {row.type === "candidate" ? (
                              <LeftFollowupAction candidateId={row.id} candidate={row} session={row.session} variant="compact" />
                            ) : null}
                          </SessionStatusCell>
                        );
                      })(),
                      decision: (() => {
                        if (row.type !== "candidate") return <span className="text-muted-foreground">-</span>;
                        const review =
                          row.decisionStatus === "approved" || row.decisionStatus === "rejected" ? row.decisionStatus : null;
                        return <DecisionCell review={review} label={review === "approved" ? "R1 Approved" : "R1 Rejected"} />;
                      })(),
                      round2: (
                        <RoundChipsCell
                          hasRound2={row.type === "candidate" && !!row.round2}
                          round2Href={row.type === "candidate" && row.round2?.id ? `/round-two/${row.round2.id}` : null}
                        />
                      ),
                      link: (() => {
                        if (row.type !== "candidate" || !row.expiresAt) {
                          return <span className="text-muted-foreground">-</span>;
                        }
                        const when = formatDate(row.expiresAt);
                        if (isLinkExpired({ session: row.session, expiresAt: row.expiresAt })) {
                          return (
                            <div className="flex flex-col items-start gap-0.5">
                              <ExpiredBadge />
                              <span className="whitespace-nowrap text-[10px] text-muted-foreground">
                                Expired {when}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExtendFor({ id: row.id, name: row.name, expiresAt: row.expiresAt });
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-medium text-primary hover:underline"
                              >
                                <CalendarClock className="h-3 w-3" />
                                Extend expiry
                              </button>
                            </div>
                          );
                        }
                        return (
                          <span className="whitespace-nowrap text-muted-foreground" title={when}>
                            {when}
                          </span>
                        );
                      })(),
                    };

                    return (
                      <TableRow
                        key={compositeId}
                        className={
                          row.type === "candidate" || hasSession ? "cursor-pointer" : undefined
                        }
                        data-state={
                          selectedIds.has(compositeId) ? "selected" : undefined
                        }
                        onClick={
                          row.type === "candidate"
                            ? () => setDetail({ id: row.id, edit: false })
                            : hasSession
                              ? () => onViewSession(session.id)
                              : undefined
                        }
                      >
                        {/* Frozen left: checkbox + name (single cell) */}
                        <TableCell className="sticky left-0 z-10 bg-background shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                          <div className="flex items-center gap-3">
                            <div onClick={(e) => e.stopPropagation()}>
                              <Checkbox
                                checked={selectedIds.has(compositeId)}
                                onCheckedChange={() =>
                                  toggleSelect(compositeId)
                                }
                              />
                            </div>
                            <span className="font-medium">
                              {row.name || (
                                <span className="text-muted-foreground">-</span>
                              )}
                            </span>
                          </div>
                        </TableCell>
                        {/* Dynamic columns (skip name — it's frozen) */}
                        {orderedColumns
                          .filter(
                            (col) =>
                              col.key !== "name" && visibleColumns.has(col.key),
                          )
                          .map((col) => (
                            <TableCell key={col.key}>
                              {cellValues[col.key]}
                            </TableCell>
                          ))}
                        {/* Frozen right: actions */}
                        <TableCell
                          onClick={(e) => e.stopPropagation()}
                          className="sticky right-0 z-10 w-10 whitespace-nowrap bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]"
                        >
                          {row.type === "candidate" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label="Edit session details"
                              title="Edit session details"
                              onClick={() => setDetail({ id: row.id, edit: true })}
                            >
                              <Pencil className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                            </Button>
                          )}
                          {row.type === "candidate" && hasResume(row) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={SESSION_ROW_ACTIONS.resume.label}
                              title={SESSION_ROW_ACTIONS.resume.label}
                              onClick={async () => {
                                try {
                                  const cv = await utils.candidate.resumeAccess.fetch({
                                    candidateId: row.id,
                                  });
                                  if (cv.url) {
                                    window.open(cv.url, "_blank", "noopener,noreferrer");
                                    return;
                                  }
                                  if (cv.markdown) {
                                    const blob = new Blob([cv.markdown], { type: "text/markdown" });
                                    const url = URL.createObjectURL(blob);
                                    window.open(url, "_blank", "noopener,noreferrer");
                                    setTimeout(() => URL.revokeObjectURL(url), 60_000);
                                    return;
                                  }
                                  throw new Error("No resume file");
                                } catch (e) {
                                  toast({
                                    title: "Resume unavailable",
                                    description: e instanceof Error ? e.message : "Could not open resume",
                                    variant: "destructive",
                                  });
                                }
                              }}
                            >
                              <SESSION_ROW_ACTIONS.resume.Icon className={cn("h-3.5 w-3.5", SESSION_ROW_ACTIONS.resume.tone)} aria-hidden />
                            </Button>
                          )}
                          {isOrgAdmin && hasSession && status === "DISQUALIFIED" && !session.supersededAt && row.type === "candidate" && (
                            <RescheduleDisqualifiedButton
                              sessionId={session.id}
                              candidateName={row.name}
                              iconOnly
                              onDone={() => void utils.invalidate()}
                            />
                          )}
                          {hasSession && (status === "COMPLETED" || status === "ABANDONED" || status === "DISQUALIFIED" || (status === "IN_PROGRESS" && !!session.interviewBeganAt)) ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={SESSION_ROW_ACTIONS.session.label}
                              title={SESSION_ROW_ACTIONS.session.label}
                              onClick={() => onViewSession(session.id)}
                            >
                              <SESSION_ROW_ACTIONS.session.Icon className={cn("h-3.5 w-3.5", SESSION_ROW_ACTIONS.session.tone)} aria-hidden />
                            </Button>
                          ) : row.type === "candidate" && row.inviteToken ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label="Copy invite link"
                              title="Copy invite link"
                              data-tour="copy-link"
                              onClick={() =>
                                handleCopyInviteLink(row.inviteToken!)
                              }
                            >
                              <LinkIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                            </Button>
                          ) : null}
                          {row.type === "candidate" && row.inviteToken ? (() => {
                            const rowEmailOk = !!deliveryOptions.data?.email && !!String(row.email ?? "").trim();
                            const rowPhone = String(row.phone ?? "").replace(/[\s()-]/g, "");
                            const rowWaOk = !!deliveryOptions.data?.whatsapp && rowPhone.startsWith("+");
                            if (isLinkExpired({ session: row.session, expiresAt: row.expiresAt })) {
                              // Expired: no send options until the expiry is extended.
                              return (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-label="Extend expiry"
                                  title="Extend expiry"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExtendFor({ id: row.id, name: row.name, expiresAt: row.expiresAt });
                                  }}
                                >
                                  <CalendarClock className="h-3.5 w-3.5 text-primary" aria-hidden />
                                </Button>
                              );
                            }
                            const fresh = needsFreshInviteLink({ session: row.session, expiresAt: row.expiresAt });
                            if (!rowEmailOk && !rowWaOk && !fresh) return null;
                            return (
                              <Popover
                                open={resendRowId === row.id}
                                onOpenChange={(open) => {
                                  setResendRowId(open ? row.id : null);
                                  if (open) {
                                    setRowSendEmail(rowEmailOk);
                                    setRowSendWhatsapp(rowWaOk);
                                  }
                                }}
                              >
                                <PopoverTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    aria-label={fresh ? "Send new link" : "Resend invite"}
                                    title={fresh ? "Send new link" : "Resend invite"}
                                    disabled={resendInviteMutation.isLoading || sendNewLinkMutation.isLoading}
                                  >
                                    <Send className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent align="end" className="w-64 space-y-3 p-3">
                                  <p className="text-xs font-medium">
                                    {fresh ? "Send new link via" : "Resend via"}
                                  </p>
                                  {rowWaOk && (
                                    <label className="flex items-start gap-2 text-sm">
                                      <Checkbox
                                        checked={rowSendWhatsapp}
                                        onCheckedChange={(v) => setRowSendWhatsapp(v === true)}
                                      />
                                      <span>
                                        WhatsApp
                                        <span className="block text-[11px] text-muted-foreground">To {rowPhone}</span>
                                      </span>
                                    </label>
                                  )}
                                  {rowEmailOk && (
                                    <label className="flex items-start gap-2 text-sm">
                                      <Checkbox
                                        checked={rowSendEmail}
                                        onCheckedChange={(v) => setRowSendEmail(v === true)}
                                      />
                                      <span>
                                        Email
                                        <span className="block text-[11px] text-muted-foreground">
                                          To {String(row.email).trim()}
                                        </span>
                                      </span>
                                    </label>
                                  )}
                                  {!rowEmailOk && !rowWaOk && (
                                    <p className="text-[11px] text-muted-foreground">
                                      No connected channel for this candidate. You can still create a new link to copy.
                                    </p>
                                  )}
                                  <Button
                                    size="sm"
                                    className="w-full"
                                    disabled={
                                      resendInviteMutation.isLoading ||
                                      sendNewLinkMutation.isLoading ||
                                      (!(rowSendEmail && rowEmailOk) && !(rowSendWhatsapp && rowWaOk) && !fresh)
                                    }
                                    onClick={() => {
                                      const channels = {
                                        email: rowSendEmail && rowEmailOk,
                                        whatsapp: rowSendWhatsapp && rowWaOk,
                                      };
                                      if (fresh) {
                                        sendNewLinkMutation.mutate({ candidateId: row.id, channels });
                                      } else if (channels.email || channels.whatsapp) {
                                        resendInviteMutation.mutate({ candidateId: row.id, channels });
                                      }
                                      setResendRowId(null);
                                    }}
                                  >
                                    {fresh ? "Send new link" : "Resend"}
                                  </Button>
                                </PopoverContent>
                              </Popover>
                            );
                          })() : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              </TooltipProvider>
            </div>

            {/* Pagination */}
            {totalRows > PAGE_SIZE_OPTIONS[0] && (
              <div className="flex items-center justify-between border-t px-4 py-3">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span>Rows per page</span>
                  <select
                    className="rounded border bg-background px-2 py-1 text-sm"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(0);
                    }}
                  >
                    {PAGE_SIZE_OPTIONS.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                  <span className="ml-2">
                    {safePage * pageSize + 1}–
                    {Math.min((safePage + 1) * pageSize, totalRows)}{" "}
                    of {totalRows}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    disabled={safePage === 0}
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-sm">
                    {safePage + 1} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setPage((p) => Math.min(totalPages - 1, p + 1))
                    }
                    disabled={safePage >= totalPages - 1}
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <AlertDialog open={confirmArchive} onOpenChange={setConfirmArchive}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete interview data</AlertDialogTitle>
            <AlertDialogDescription>
              Recordings, screenshots, and the transcript for {selectedSessionIds.length} session
              {selectedSessionIds.length === 1 ? "" : "s"} are removed. The candidate name and
              score stay on the History tab.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                archiveMutation.mutate({ ids: selectedSessionIds });
                setConfirmArchive(false);
              }}
            >
              Delete data
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation dialog */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Sessions</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete {selectedIds.size} session
              {selectedIds.size > 1 ? "s" : ""}? This will permanently remove
              the selected entries and any associated data. This action cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                handleBulkDelete();
                setConfirmDelete(false);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialogs */}
      <CandidateCreateDialog
        interviewId={interviewId}
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={invalidateAll}
      />
      <CandidateImportDialog
        interviewId={interviewId}
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={invalidateAll}
      />
      <ResumeImportDialog
        interviewId={interviewId}
        open={resumeImportOpen}
        onOpenChange={setResumeImportOpen}
        onImported={invalidateAll}
      />
      <ResumeImportDialog
        interviewId={interviewId}
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        onImported={invalidateAll}
        bulk
      />
      <CandidateDetailSheet
        candidateId={detail?.id ?? null}
        startInEdit={detail?.edit ?? false}
        onOpenChange={(o) => !o && setDetail(null)}
        onSaved={invalidateAll}
      />
      {extendFor && (
        <ExtendExpiryDialog
          open
          onOpenChange={(o) => !o && setExtendFor(null)}
          candidateId={extendFor.id}
          candidateName={extendFor.name}
          expiresAt={extendFor.expiresAt}
          onExtended={invalidateAll}
          onExtendAndSend={() => setDetail({ id: extendFor.id, edit: false })}
          sendLabel="Extend & open send options"
        />
      )}
    </div>
  );
}
