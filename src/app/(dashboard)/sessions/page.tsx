/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { listDurationSeconds } from "@/lib/session-activity";
import { LIVE_POLL_MS } from "@/lib/live-poll";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  formatDate,
  formatDuration,
  formatRoundExport,
  getCandidateField,
  getReviewOutcome,
  getSessionScore,
  getSessionStatus,
  getStartDate,
  getTimeRangeCutoff,
  isRowLinkExpired,
  reviewOutcomeLabel,
  rowFollowup,
  rowHasRound2,
  type SortDir,
  type SortKey,
  type UnifiedRow,
} from "@/lib/session-lists/all-sessions";
import { useAppLocale } from "@/components/app-locale-provider";
import { useProject } from "@/components/project-provider";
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
import { Checkbox } from "@/components/ui/checkbox";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { exportToXlsx } from "@/lib/export-xlsx";
import { ScoreWithBreakdown } from "@/components/session/score-with-breakdown";
import { formatSessionStatusLabel } from "@/lib/preflight";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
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
    Download,
    Pencil,
    GripVertical,
    ListFilter,
    Loader2,
    Search,
    Settings,
    Trash2,
    X,
    RotateCcw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useColumnResize } from "@/hooks/use-column-resize";
import { CandidateDetailSheet } from "@/components/candidates/candidate-detail-sheet";
import { ExpiredBadge, ExtendExpiryDialog } from "@/components/candidates/extend-expiry-dialog";
import { LeftFollowupAction } from "@/components/candidates/left-followup-action";
import { RoundFilterSegments } from "@/components/round-two/round-filter-segments";
import { RoundTwoStatusBadge } from "@/components/round-two/status-badge";
import { DecisionCell, RoundChipsCell, SESSION_ROW_ACTIONS, SessionStatusCell } from "@/components/sessions/session-table-cells";
import { latestRoundStatus } from "@/lib/round-details";
import {
  clampRoundFilter,
  type RoundFilterValue,
} from "@/lib/round-two/round-filter";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */


/* ------------------------------------------------------------------ */
/*  Column definitions                                                 */
/* ------------------------------------------------------------------ */

type ColumnDef = {
  key: string;
  label: string;
  sortKey: SortKey;
  defaultVisible: boolean;
  alwaysVisible?: boolean;
};

const COLUMNS: ColumnDef[] = [
  {
    key: "interview",
    label: "Interview",
    sortKey: "interview",
    defaultVisible: true,
    alwaysVisible: true,
  },
  { key: "role", label: "Role", sortKey: "role", defaultVisible: true },
  { key: "name", label: "Name", sortKey: "name", defaultVisible: true },
  { key: "email", label: "Email", sortKey: "email", defaultVisible: true },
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
  { key: "status", label: "Status", sortKey: "status", defaultVisible: true },
  { key: "round", label: "Round", sortKey: "round", defaultVisible: true },
  { key: "decision", label: "Decision", sortKey: "decision", defaultVisible: true },
  { key: "link", label: "Link", sortKey: "link", defaultVisible: false },
  { key: "followup", label: "Follow-up", sortKey: "followup", defaultVisible: false },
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
    defaultVisible: false,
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
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function CandidatesPage() {
  const colTableRef = useRef<HTMLTableElement>(null);
  const colResize = useColumnResize(colTableRef, "all-sessions");
  const { locale } = useAppLocale();
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const { can: canPerm } = useOrgPermissions();
  const { currentProject } = useProject();
  const projectId = currentProject?.id;
  const isZh = locale === "zh";
  const columnLabel: Record<string, string> = {
    interview: isZh ? "面试" : "Interview",
    name: isZh ? "姓名" : "Name",
    email: isZh ? "邮箱" : "Email",
    phone: isZh ? "电话" : "Phone",
    gender: isZh ? "性别" : "Gender",
    birthday: isZh ? "生日" : "Birthday",
    education: isZh ? "学历" : "Education",
    school: isZh ? "学校" : "School",
    major: isZh ? "专业" : "Major",
    gradYear: isZh ? "毕业年份" : "Grad Year",
    experience: isZh ? "经验" : "Experience",
    notes: isZh ? "备注" : "Notes",
    status: isZh ? "状态" : "Status",
    round: isZh ? "轮次" : "Round",
    decision: isZh ? "决定" : "Decision",
    score: isZh ? "分数" : "Score",
    duration: isZh ? "时长" : "Duration",
    started: isZh ? "开始时间" : "Started",
    finished: isZh ? "结束时间" : "Finished",
    source: isZh ? "来源" : "Source",
    created: isZh ? "创建时间" : "Created",
  };
  const timeRangeOptions = [
    { value: "ALL", label: isZh ? "全部时间" : "All Time" },
    { value: "today", label: isZh ? "今天" : "Today" },
    { value: "1d", label: isZh ? "过去 1 天" : "Past 1 day" },
    { value: "3d", label: isZh ? "过去 3 天" : "Past 3 days" },
    { value: "7d", label: isZh ? "过去 7 天" : "Past 7 days" },
    { value: "14d", label: isZh ? "过去 14 天" : "Past 14 days" },
    { value: "30d", label: isZh ? "过去 30 天" : "Past 30 days" },
    { value: "90d", label: isZh ? "过去 90 天" : "Past 90 days" },
  ];
  const statusLabel = useCallback((row: UnifiedRow) => {
    const label = formatSessionStatusLabel(row.session);
    if (!isZh) return label;
    switch (label) {
      case "Completed":
        return "已完成";
      case "In Progress":
        return "进行中";
      case "Abandoned":
        return "已放弃";
      case "Not Started":
        return "未开始";
      case "Opened link":
        return "已打开链接";
      case "Setting up":
        return "准备中";
      case "Disqualified":
        return "已取消资格";
      default:
        return label;
    }
  }, [isZh]);
  const sourceLabel = useCallback((source: "walkin" | "candidate") =>
    source === "walkin"
      ? isZh
        ? "现场"
        : "Walk-in"
      : isZh
        ? "邀请"
        : "Invited", [isZh]);

  // ── State ──
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [timeRange, setTimeRange] = useState("ALL");
  const [roundFilter, setRoundFilter] = useState<RoundFilterValue>("ALL");
  const [sortKey, setSortKey] = useState<SortKey | null>("recent");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [extendFor, setExtendFor] = useState<{ id: string; name: string | null; expiresAt: string | null } | null>(null);
  const [detailEdit, setDetailEdit] = useState(false);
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

  // ── Data ──
  const roundMeta = trpc.roundTwo.projectRoundMeta.useQuery(
    { projectId: projectId ?? "" },
    { enabled: !!projectId },
  );
  const maxRound = roundMeta.data?.maxRound ?? 1;
  const effectiveRoundFilter = clampRoundFilter(roundFilter, maxRound);
  // Search / filters / sort / paging run on the server; the browser gets one page.
  const debouncedSearch = useDebouncedValue(searchQuery.trim(), 300);
  const since = useMemo(() => getTimeRangeCutoff(timeRange)?.toISOString() ?? null, [timeRange]);
  const listQuery = useMemo(
    () => ({
      projectId: projectId ?? undefined,
      search: debouncedSearch || undefined,
      status: statusFilter as "ALL",
      since,
      sinceIncludesCreated: timeRange === "today",
      round: effectiveRoundFilter,
      sortKey: sortKey ?? null,
      sortDir,
    }),
    [projectId, debouncedSearch, statusFilter, since, timeRange, effectiveRoundFilter, sortKey, sortDir],
  );
  const candidateList = trpc.candidate.listAll.useQuery(
    { ...listQuery, page, pageSize },
    {
      enabled: !!projectId,
      keepPreviousData: true,
      refetchInterval: (data) => (data?.hasLive ? LIVE_POLL_MS : false),
    },
  );
  const r2CandidateIds = useMemo(
    () => new Set(roundMeta.data?.r2CandidateIds ?? []),
    [roundMeta.data?.r2CandidateIds],
  );
  const r2ByCandidateId = roundMeta.data?.r2ByCandidateId ?? {};

  const removeCandidatesMutation = trpc.candidate.removeMany.useMutation({
    onSuccess: () => invalidateAll(),
    onError: (err) => {
      toast({
        title: isZh ? "删除失败" : "Failed to remove",
        description: err.message,
        variant: "destructive",
      });
    },
  });
  const removeSessionsMutation = trpc.session.deleteMany.useMutation({
    onSuccess: () => invalidateAll(),
    onError: (err) => {
      toast({
        title: isZh ? "删除失败" : "Failed to remove",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const invalidateAll = useCallback(() => {
    utils.candidate.listAll.invalidate();
  }, [utils]);

  const isFiltering =
    searchQuery.trim() ||
    statusFilter !== "ALL" ||
    timeRange !== "ALL" ||
    effectiveRoundFilter !== "ALL";

  // ── Current page (server-paged) ──
  const paginatedRows: UnifiedRow[] = useMemo(() => candidateList.data?.rows ?? [], [candidateList.data]);
  const totalRows = candidateList.data?.total ?? 0;
  const totalPages = candidateList.data?.pageCount ?? 1;
  const safePage = candidateList.data?.page ?? page;
  const listTruncated = !!candidateList.data?.truncated;

  // A new search / filter starts from the first page.
  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, statusFilter, timeRange, effectiveRoundFilter, pageSize]);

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
    removeCandidatesMutation.isLoading || removeSessionsMutation.isLoading;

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
          title: isZh
            ? `已移除 ${selectedIds.size} 条记录`
            : `${selectedIds.size} entry${selectedIds.size > 1 ? "s" : ""} removed`,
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
  }, [
    isZh,
    selectedIds,
    removeCandidatesMutation,
    removeSessionsMutation,
    toast,
  ]);

  // Frozen column + ordered dynamic columns
  const frozenCol = COLUMNS.find((c) => c.alwaysVisible)!;
  const orderedColumns = useMemo(() => {
    const orderMap = new Map(columnOrder.map((key, idx) => [key, idx]));
    return [...COLUMNS].sort(
      (a, b) => (orderMap.get(a.key) ?? 0) - (orderMap.get(b.key) ?? 0),
    );
  }, [columnOrder]);
  const dynamicColumns = orderedColumns.filter(
    (c) => c !== frozenCol && visibleColumns.has(c.key),
  );

  // Navigate to session detail
  const handleRowClick = (row: UnifiedRow) => {
    const session = row.session;
    if (!session || getSessionStatus(row) === "Not Started") return;
    window.open(
      `/interviews/${row.interviewId}/edit/sessions?session=${session.id}`,
      "_blank",
    );
  };

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = useCallback(async () => {
    const visibleCols = [frozenCol, ...dynamicColumns];
    // Export every row that matches the filters, not just the visible page.
    setIsExporting(true);
    let allRows: UnifiedRow[] = [];
    try {
      const res = await utils.candidate.listAll.fetch({ ...listQuery, page: 0, pageSize: 100, all: true });
      allRows = res.rows;
    } catch (err) {
      toast({
        title: isZh ? "导出失败" : "Export failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
      return;
    } finally {
      setIsExporting(false);
    }
    const rows = allRows.map((row) => {
      const c = getCandidateField(row);
      const status = getSessionStatus(row);
      const session = row.session;
      const hasSession = !!session && status !== "Not Started";
      const record: Record<string, string | number | null> = {};
      for (const col of visibleCols) {
        switch (col.key) {
          case "interview":
            record[col.label] = row.interviewTitle;
            break;
          case "role":
            record[col.label] = row.jobRole;
            break;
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
            record[col.label] = sourceLabel(row.type);
            break;
          case "status":
            record[col.label] = statusLabel(row);
            break;
          case "round":
            record[col.label] = formatRoundExport(row, r2CandidateIds, isZh);
            break;
          case "decision": {
            const review = getReviewOutcome(row);
            const label = reviewOutcomeLabel(review, isZh);
            record[col.label] =
              label && review && review !== "followup_sent"
                ? `${isZh ? "第1轮" : "R1"} ${label}`
                : "";
            break;
          }
          case "followup": {
            const f = rowFollowup(row);
            record[col.label] = !f.relevant
              ? ""
              : f.sent
                ? `Sent ${f.sentAt ? formatDate(f.sentAt) : ""}`.trim()
                : `Not sent${f.error ? `: ${f.error}` : ""}`;
            break;
          }
          case "link": {
            const exp = getCandidateField(row)?.expiresAt;
            record[col.label] = isRowLinkExpired(row)
              ? `Expired ${formatDate(exp)}`
              : exp
                ? `Valid until ${formatDate(exp)}`
                : "";
            break;
          }
        }
      }
      return record;
    });
    exportToXlsx(rows, `sessions-${new Date().toISOString().slice(0, 10)}`);
  }, [
    dynamicColumns,
    frozenCol,
    isZh,
    listQuery,
    r2CandidateIds,
    sourceLabel,
    statusLabel,
    toast,
    utils,
  ]);

  // ── Cell values ──
  function getCellValue(row: UnifiedRow, key: string): JSX.Element | string {
    const c = getCandidateField(row);
    const status = getSessionStatus(row);
    const session = row.session;
    const hasSession = !!session && status !== "Not Started";

    switch (key) {
      case "role":
        return (
          <span className="max-w-[160px] truncate font-medium" title={row.jobRole}>
            {row.jobRole}
          </span>
        );
      case "name":
        return (
          <span className="font-medium">
            {row.name || <span className="text-muted-foreground">-</span>}
          </span>
        );
      case "email":
        return (
          <span className="text-muted-foreground">{row.email || "-"}</span>
        );
      case "phone":
        return (
          <span className="whitespace-nowrap text-muted-foreground">
            {c?.phone || "-"}
          </span>
        );
      case "gender":
        return (
          <span className="text-muted-foreground">{c?.gender || "-"}</span>
        );
      case "birthday":
        return (
          <span className="text-muted-foreground">{c?.birthday || "-"}</span>
        );
      case "education":
        return (
          <span className="text-muted-foreground">{c?.education || "-"}</span>
        );
      case "school":
        return (
          <span className="max-w-[200px] truncate text-muted-foreground">
            {c?.school || "-"}
          </span>
        );
      case "major":
        return (
          <span className="max-w-[160px] truncate text-muted-foreground">
            {c?.major || "-"}
          </span>
        );
      case "gradYear":
        return (
          <span className="text-muted-foreground">
            {c?.graduationYear || "-"}
          </span>
        );
      case "experience":
        return (
          <span className="text-muted-foreground">
            {c?.workExperience || "-"}
          </span>
        );
      case "notes":
        return (
          <span
            className="block max-w-[200px] truncate text-muted-foreground"
            title={c?.notes || undefined}
          >
            {c?.notes || "-"}
          </span>
        );
      case "created":
        return (
          <span className="whitespace-nowrap">
            {c?.createdAt ? formatDate(c.createdAt) : "-"}
          </span>
        );
      case "score":
        return <ScoreWithBreakdown insights={session?.insights} />;
      case "duration":
        return (
          <span>
            {hasSession ? formatDuration(listDurationSeconds(session)) : "-"}
          </span>
        );
      case "started":
        return (
          <span className="whitespace-nowrap">
            {hasSession ? formatDate(getStartDate(row)) : "-"}
          </span>
        );
      case "finished":
        return (
          <span className="whitespace-nowrap">
            {hasSession && session.completedAt
              ? formatDate(session.completedAt)
              : "-"}
          </span>
        );
      case "source":
        return row.type === "walkin" ? (
          <Badge variant="secondary" className="whitespace-nowrap text-xs">
            {sourceLabel("walkin")}
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className="whitespace-nowrap border-transparent bg-primary/5 text-xs text-primary"
          >
            {sourceLabel("candidate")}
          </Badge>
        );
      case "status": {
        // Round 2 filter → show live-panel status, not Round 1 session labels.
        if (effectiveRoundFilter === 2 && row.type === "candidate") {
          const r2 = r2ByCandidateId[row.id];
          return r2 ? (
            <div className="flex flex-col items-start gap-0.5">
              <RoundTwoStatusBadge status={r2.status} />
            </div>
          ) : (
            <span className="text-muted-foreground">-</span>
          );
        }
        // "All rounds": once a candidate has a Round 2 that is scheduled / live / ended, lead with it
        // (the Round 1 status stays underneath) instead of showing only the older Round 1 result.
        const latestR2 = effectiveRoundFilter !== 1 && row.type === "candidate" ? r2ByCandidateId[row.id] : undefined;
        const leadR2 = !!latestR2 && latestRoundStatus(statusLabel(row), latestR2).round === 2;
        return (
          <SessionStatusCell
            r1Label={statusLabel(row)}
            session={row.session}
            linkExpired={isRowLinkExpired(row)}
            r2Status={leadR2 ? latestR2!.status : null}
            r1Short={isZh ? "第1轮" : "R1"}
            r2Short={isZh ? "第2轮" : "R2"}
            quitEarlyLabel={isZh ? "提前退出" : undefined}
          />
        );
      }
      case "round": {
        return (
          <RoundChipsCell
            hasRound2={rowHasRound2(row, r2CandidateIds)}
            round1Label={isZh ? "第1轮" : "Round 1"}
            round2Label={isZh ? "第2轮" : "Round 2"}
          />
        );
      }
      case "decision": {
        const review = getReviewOutcome(row);
        // Incomplete follow-up lives in Follow-up column — not Decision.
        return <DecisionCell review={review} label={reviewOutcomeLabel(review, isZh)} />;
      }
      case "followup":
        return c && rowFollowup(row).relevant ? (
          <LeftFollowupAction candidateId={c.id} candidate={c} session={row.session} variant="compact" />
        ) : (
          <span className="text-muted-foreground">-</span>
        );
      case "link": {
        if (!c?.expiresAt) return <span className="text-muted-foreground">-</span>;
        const exp = new Date(c.expiresAt);
        const when = exp.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        if (isRowLinkExpired(row)) {
          return (
            <div className="flex flex-col items-start gap-0.5">
              <ExpiredBadge />
              <span className="text-[10px] text-muted-foreground">Expired {when}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExtendFor({ id: c.id, name: c.name, expiresAt: c.expiresAt });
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
          <span className="whitespace-nowrap text-muted-foreground">
            {status === "COMPLETED" || status === "DISQUALIFIED" ? "-" : `Until ${when}`}
          </span>
        );
      }
      default:
        return "-";
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold">{isZh ? "会话" : "Sessions"}</h1>
        <p className="text-muted-foreground">
          {isZh
            ? "查看所有面试中的会话"
            : "All sessions across your interviews"}
        </p>
      </div>

      {/* Filters toolbar: search + status primary; time/round in Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={
              isZh
                ? "按面试、姓名或邮箱搜索..."
                : "Search by interview, name, or email..."
            }
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(0);
            }}
            className="pl-9"
          />
        </div>

        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-[190px]">
            <CircleDot className="mr-2 h-4 w-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">
              {isZh ? "全部状态" : "All Status"}
            </SelectItem>
            <SelectItem value="APPROVED">
              {isZh ? "第1轮 已通过 / 入选" : "R1 Approved / Selected"}
            </SelectItem>
            <SelectItem value="REJECTED">
              {isZh ? "第1轮 已拒绝" : "R1 Rejected"}
            </SelectItem>
            <SelectItem value="PUT_ASIDE">
              {isZh ? "第1轮 暂存" : "R1 Put aside"}
            </SelectItem>
            <SelectItem value="PENDING_REVIEW">
              {isZh ? "待审核" : "Pending review"}
            </SelectItem>
            <SelectItem value="DECISION_FOLLOWUP">
              {isZh ? "已发不完整跟进" : "Incomplete follow-up"}
            </SelectItem>
            <SelectItem value="COMPLETED">
              {isZh ? "已完成" : "Completed"}
            </SelectItem>
            <SelectItem value="IN_PROGRESS">
              {isZh ? "进行中" : "In Progress"}
            </SelectItem>
            <SelectItem value="ABANDONED">
              {isZh ? "已放弃" : "Abandoned"}
            </SelectItem>
            <SelectItem value="DISQUALIFIED">
              {isZh ? "已取消资格" : "Disqualified"}
            </SelectItem>
            <SelectItem value="NOT_STARTED">
              {isZh ? "未开始" : "Not Started"}
            </SelectItem>
            <SelectItem value="EXPIRED">
              {isZh ? "链接已过期" : "Link Expired"}
            </SelectItem>
            <SelectItem value="FOLLOWUP_SENT">
              {isZh ? "已发送跟进" : "Follow-up Sent"}
            </SelectItem>
            <SelectItem value="FOLLOWUP_NOT_SENT">
              {isZh ? "未发送跟进" : "Follow-up Not Sent"}
            </SelectItem>
          </SelectContent>
        </Select>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="gap-2">
              <ListFilter className="h-4 w-4" />
              {isZh ? "筛选" : "Filters"}
              {(timeRange !== "ALL" ? 1 : 0) +
                (effectiveRoundFilter !== "ALL" ? 1 : 0) >
                0 && (
                <Badge variant="secondary" className="h-5 min-w-5 px-1.5">
                  {(timeRange !== "ALL" ? 1 : 0) +
                    (effectiveRoundFilter !== "ALL" ? 1 : 0)}
                </Badge>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 space-y-3 p-3">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                {isZh ? "时间" : "Time"}
              </p>
              <Select
                value={timeRange}
                onValueChange={(v) => {
                  setTimeRange(v);
                  setPage(0);
                }}
              >
                <SelectTrigger className="w-full">
                  <Calendar className="mr-2 h-4 w-4 text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {timeRangeOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                {isZh ? "轮次" : "Round"}
              </p>
              <RoundFilterSegments
                value={effectiveRoundFilter}
                maxRound={maxRound}
                onChange={(v) => {
                  setRoundFilter(v);
                  setPage(0);
                }}
              />
            </div>
          </PopoverContent>
        </Popover>

        <Button
          variant="outline"
          onClick={() => void handleExport()}
          disabled={totalRows === 0 || isExporting}
        >
          {isExporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          {isZh ? "导出" : "Export"}
        </Button>

        {selectedIds.size > 0 && (
          <>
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
              {isZh
                ? `删除（${selectedIds.size}）`
                : `Delete (${selectedIds.size})`}
            </Button>)}
            <Button variant="outline" onClick={() => setSelectedIds(new Set())}>
              <X className="mr-1 h-4 w-4" />
              {isZh ? "取消" : "Cancel"}
            </Button>
          </>
        )}
      </div>

      {listTruncated && (
        <p className="text-sm text-amber-600" role="status">
          {isZh
            ? "此项目会话过多，仅搜索了最新的 5000 条记录。请使用筛选条件缩小范围。"
            : "This project has more sessions than one list can scan — only the newest 5,000 are searched. Use filters to narrow it down."}
        </p>
      )}
      {candidateList.isError && (
        <div className="flex items-center justify-between rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm" role="alert">
          <span className="text-destructive">
            {isZh ? "无法加载会话：" : "Couldn't load sessions: "}
            {candidateList.error?.message}
          </span>
          <Button variant="outline" size="sm" onClick={() => void candidateList.refetch()}>
            {isZh ? "重试" : "Retry"}
          </Button>
        </div>
      )}

      {/* Table */}
      <div className="rounded-lg border">
        {!candidateList.isLoading && !candidateList.isError && paginatedRows.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">
            {isFiltering
              ? isZh
                ? "没有符合筛选条件的会话。"
                : "No sessions match your filters."
              : isZh
                ? "还没有会话。"
                : "No sessions yet."}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto code-scrollbar">
              <Table ref={colTableRef} className="border-collapse">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {/* Frozen left: checkbox + interview name */}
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
                          className="group inline-flex items-center gap-1 select-none whitespace-nowrap hover:text-foreground"
                          onClick={() => handleSort(frozenCol.sortKey)}
                        >
                          {columnLabel[frozenCol.key] ?? frozenCol.label}
                          {sortKey === frozenCol.sortKey ? (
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

                    {/* Dynamic columns */}
                    {dynamicColumns.map((col) => (
                      <SortableHead
                        key={col.key}
                        colKey={col.key}
                        label={columnLabel[col.key] ?? col.label}
                        sortKey={col.sortKey}
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={handleSort}
                      />
                    ))}

                    {/* Frozen right: gear icon */}
                    <TableHead data-col="__settings" data-col-fixed className="sticky right-0 z-20 w-10 bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label={isZh ? "列设置" : "Column settings"}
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
                                    {columnLabel[col.key] ?? col.label}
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
                  {candidateList.isLoading ? (
                    Array.from({ length: 5 }).map((_, idx) => (
                      <TableRow key={`skeleton-candidate-${idx}`}>
                        <TableCell className="sticky left-0 z-10 bg-background shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                          <div className="flex items-center gap-3">
                            <Skeleton className="h-4 w-4 rounded" />
                            <Skeleton className="h-4 w-32 rounded" />
                          </div>
                        </TableCell>
                        {dynamicColumns.map((col) => (
                          <TableCell key={col.key}>
                            {col.key === "status" ? (
                              <Skeleton className="h-5 w-20 rounded-full" />
                            ) : col.key === "score" || col.key === "duration" || col.key === "messages" ? (
                              <Skeleton className="h-4 w-12 rounded" />
                            ) : (
                              <Skeleton className="h-4 w-28 rounded" />
                            )}
                          </TableCell>
                        ))}
                        <TableCell className="sticky right-0 z-10 w-10 bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                          <Skeleton className="h-6 w-6 rounded-md" />
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    paginatedRows.map((row) => {
                    const status = getSessionStatus(row);
                    const hasSession =
                      !!row.session && status !== "Not Started";
                    const compositeId = `${row.type}-${row.id}`;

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
                            ? () => {
                                setDetailEdit(false);
                                setDetailId(row.id);
                              }
                            : hasSession
                              ? () => handleRowClick(row)
                              : undefined
                        }
                      >
                        {/* Frozen left: checkbox + interview */}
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
                              {row.interviewTitle}
                            </span>
                          </div>
                        </TableCell>

                        {/* Dynamic columns */}
                        {dynamicColumns.map((col) => (
                          <TableCell key={col.key}>
                            {getCellValue(row, col.key)}
                          </TableCell>
                        ))}

                        {/* Frozen right: action */}
                        <TableCell
                          onClick={(e) => e.stopPropagation()}
                          className="sticky right-0 z-10 w-10 whitespace-nowrap bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]"
                        >
                          {row.type === "candidate" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={isZh ? "编辑" : "Edit session details"}
                              title={isZh ? "编辑" : "Edit session details"}
                              onClick={() => {
                                setDetailEdit(true);
                                setDetailId(row.id);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                            </Button>
                          )}
                          {hasSession && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={
                                isZh ? "查看会话报告" : SESSION_ROW_ACTIONS.session.label
                              }
                              title={
                                isZh ? "查看会话报告" : SESSION_ROW_ACTIONS.session.label
                              }
                              onClick={() => handleRowClick(row)}
                            >
                              <SESSION_ROW_ACTIONS.session.Icon className={cn("h-3.5 w-3.5", SESSION_ROW_ACTIONS.session.tone)} aria-hidden />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  }))}
                </TableBody>
              </Table>
            </div>

            {/* Pagination */}
            {totalRows > PAGE_SIZE_OPTIONS[0] && (
              <div className="flex items-center justify-between border-t px-4 py-3">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span>{isZh ? "每页行数" : "Rows per page"}</span>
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
                    {isZh ? " / 共 " : " of "} {totalRows}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    disabled={safePage === 0}
                    aria-label={isZh ? "上一页" : "Previous page"}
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
                    aria-label={isZh ? "下一页" : "Next page"}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Delete confirmation dialog */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isZh ? "删除会话" : "Delete Sessions"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {isZh
                ? `确认要删除 ${selectedIds.size} 个会话吗？这会永久移除所选记录及其关联数据，此操作无法撤销。`
                : `Are you sure you want to delete ${selectedIds.size} session${selectedIds.size > 1 ? "s" : ""}? This will permanently remove the selected entries and any associated data. This action cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{isZh ? "取消" : "Cancel"}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                handleBulkDelete();
                setConfirmDelete(false);
              }}
            >
              {isZh ? "删除" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <CandidateDetailSheet
        candidateId={detailId}
        startInEdit={detailEdit}
        onOpenChange={(o) => !o && setDetailId(null)}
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
          sendLabel="Extend & open send options"
          onExtendAndSend={() => {
            // Hand over to the detail panel, whose resend / follow-up controls are live again.
            setDetailEdit(false);
            setDetailId(extendFor.id);
          }}
        />
      )}
    </div>
  );
}
