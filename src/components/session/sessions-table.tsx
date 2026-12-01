"use client";

import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { listDurationSeconds } from "@/lib/session-activity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useColumnResize } from "@/hooks/use-column-resize";
import { RotateCcw } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { trpc } from "@/lib/trpc/client";
import {
  Hugeicon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowUpDownIcon,
  Calendar01Icon,
  Tick01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CircleDotIcon,
  ExternalLinkIcon,
  DragDropVerticalIcon,
  Loading03Icon,
  Search01Icon,
  Settings01Icon,
  Delete02Icon,
  Cancel01Icon,
  Download01Icon,
  FilterIcon,
} from "@/components/ui/hugeicon";
import { exportToXlsx } from "@/lib/export-xlsx";
import { cleanInterviewTitle } from "@/lib/documents/candidate-name";
import { resolveJobRole } from "@/lib/job-role";
import { rejectTagLabel } from "@/lib/reject-tags";
import { cn } from "@/lib/utils";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

function sessionJobRole(session: SessionRow): string {
  return (
    resolveJobRole({
      jobRole: session.interview?.jobRole,
      title: cleanInterviewTitle(session.interview?.title) || session.interview?.title,
      objective: session.interview?.objective,
    }) ?? "—"
  );
}

function sessionInterviewTitle(session: SessionRow): string {
  return cleanInterviewTitle(session.interview?.title) || session.interview?.title || "-";
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

export interface SessionRow {
  id: string;
  participantName: string | null;
  participantEmail: string | null;
  status: string;
  totalDurationSeconds: number | null;
  createdAt: string | Date;
  _count: { messages: number };
  integrityDoubtfulAt?: string | null;
  integrityDoubtfulRemark?: string | null;
  mediaReviewStatus?: string | null;
  rejectReason?: string | null;
  rejectTags?: string[] | null;
  interview?: { id: string; title: string; objective?: string | null; jobRole?: string | null };
}

export type SortKey =
  | "interview"
  | "role"
  | "participant"
  | "email"
  | "status"
  | "messages"
  | "duration"
  | "date";

export type SortDir = "asc" | "desc";

/** What the table asks a server-paged parent to load. */
export interface SessionsTableQuery {
  search: string;
  status: string;
  /** ISO lower bound for the time-range filter, or null. */
  since: string | null;
  sortKey: SortKey;
  sortDir: SortDir;
  page: number;
  pageSize: number;
}

export interface SessionsTableServerPaging {
  /** Rows matching the filters across all pages. */
  total: number;
  /** Page the server actually returned (clamped). */
  page: number;
  pageCount: number;
  onQueryChange: (q: SessionsTableQuery) => void;
  /** Every filtered row, for export. */
  fetchAll: () => Promise<SessionRow[]>;
}

export interface SessionsTableProps {
  /** Client mode: every row. Server mode (`server` set): just the current page. */
  sessions: SessionRow[];
  /** Search, filter, sort and paging happen on the server; `sessions` is one page. */
  server?: SessionsTableServerPaging;
  isLoading: boolean;
  showInterviewColumn?: boolean;
  onSessionClick: (session: SessionRow) => void;
  onDeleteSuccess?: () => void;
  rowClickable?: boolean;
  searchPlaceholder?: string;
  emptyFilterMessage?: string;
  emptyMessage?: string;
  /** localStorage key suffix for resized column widths. */
  columnStorageKey?: string;
}

/* ------------------------------------------------------------------ */
/*  Column definitions                                                 */
/* ------------------------------------------------------------------ */

type ColumnDef = {
  key: string;
  label: string;
  sortKey: SortKey;
  defaultVisible: boolean;
  alwaysVisible?: boolean;
  /** Only shown when showInterviewColumn is true. */
  interviewOnly?: boolean;
};

const COLUMNS: ColumnDef[] = [
  { key: "interview",  label: "Interview",   sortKey: "interview",   defaultVisible: true,  alwaysVisible: true, interviewOnly: true },
  { key: "role",       label: "Role",        sortKey: "role",        defaultVisible: true },
  { key: "participant", label: "Participant", sortKey: "participant", defaultVisible: true },
  { key: "email",      label: "Email",       sortKey: "email",       defaultVisible: true },
  { key: "status",     label: "Status",      sortKey: "status",      defaultVisible: true },
  { key: "messages",   label: "Messages",    sortKey: "messages",    defaultVisible: true },
  { key: "duration",   label: "Duration",    sortKey: "duration",    defaultVisible: true },
  { key: "date",       label: "Date",        sortKey: "date",        defaultVisible: true },
];

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const PAGE_SIZE_OPTIONS = [10, 20, 50];

const TIME_RANGE_OPTIONS = [
  { value: "ALL", label: "All Time" },
  { value: "30m", label: "Past 30 min" },
  { value: "1h", label: "Past 1 hour" },
  { value: "6h", label: "Past 6 hours" },
  { value: "1d", label: "Past 1 day" },
  { value: "3d", label: "Past 3 days" },
  { value: "7d", label: "Past 7 days" },
  { value: "14d", label: "Past 14 days" },
  { value: "30d", label: "Past 30 days" },
  { value: "90d", label: "Past 90 days" },
] as const;

function getTimeRangeCutoff(value: string): Date | null {
  const now = Date.now();
  const ms: Record<string, number> = {
    "30m": 30 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "6h": 6 * 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
    "3d": 3 * 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "14d": 14 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000,
    "90d": 90 * 24 * 60 * 60 * 1000,
  };
  if (!ms[value]) return null;
  return new Date(now - ms[value]);
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function getSortValue(session: SessionRow, key: SortKey): string | number {
  switch (key) {
    case "interview":
      return sessionInterviewTitle(session).toLowerCase();
    case "role":
      return sessionJobRole(session).toLowerCase();
    case "participant":
      return (session.participantName ?? "").toLowerCase();
    case "email":
      return (session.participantEmail ?? "").toLowerCase();
    case "status":
      return session.status;
    case "messages":
      return session._count.messages;
    case "duration":
      return listDurationSeconds(session) ?? -1;
    case "date":
      return new Date(session.createdAt).getTime();
  }
}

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
            <Hugeicon icon={ArrowUp01Icon} className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <Hugeicon icon={ArrowDown01Icon} className="h-3.5 w-3.5" aria-hidden />
          )
        ) : (
          <Hugeicon
            icon={ArrowUpDownIcon}
            className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-40"
            aria-hidden
          />
        )}
      </button>
    </TableHead>
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

function formatFreed(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function SessionsTable({
  sessions,
  isLoading,
  showInterviewColumn = false,
  onSessionClick,
  onDeleteSuccess,
  rowClickable = true,
  searchPlaceholder = "Search by participant or email...",
  emptyFilterMessage = "No sessions match your search.",
  emptyMessage = "No sessions found.",
  server,
  columnStorageKey,
}: SessionsTableProps) {
  const colTableRef = useRef<HTMLTableElement>(null);
  const colResize = useColumnResize(colTableRef, columnStorageKey ?? (showInterviewColumn ? "sessions-table" : "interview-results"));
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const { can: canPerm } = useOrgPermissions();

  // ── State ──
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [timeRange, setTimeRange] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey | null>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SessionRow | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(
    () => new Set(COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key)),
  );
  const [columnOrder, setColumnOrder] = useState<string[]>(
    () => COLUMNS.map((c) => c.key),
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

  const handleGripPointerDown = useCallback((key: string, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    draggingColRef.current = key;
    dragOverColRef.current = null;
    setDraggingCol(key);
    setDragOverCol(null);
  }, []);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingColRef.current) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const row = el?.closest<HTMLElement>("[data-col-key]");
      const key = row?.dataset.colKey ?? null;
      if (key && key !== draggingColRef.current && key !== dragOverColRef.current) {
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

  // Active columns depending on context, sorted by columnOrder
  const activeColumns = useMemo(
    () => {
      const filtered = COLUMNS.filter((col) => {
        if (col.interviewOnly && !showInterviewColumn) return false;
        return true;
      });
      const orderMap = new Map(columnOrder.map((key, idx) => [key, idx]));
      return [...filtered].sort(
        (a, b) => (orderMap.get(a.key) ?? 0) - (orderMap.get(b.key) ?? 0),
      );
    },
    [showInterviewColumn, columnOrder],
  );

  // The first always-visible column is the frozen left column
  const frozenCol = activeColumns.find((c) => c.alwaysVisible);
  const dynamicColumns = activeColumns.filter(
    (c) => c !== frozenCol && visibleColumns.has(c.key),
  );

  // ── Mutations ──
  const deleteMutation = trpc.session.deleteMany.useMutation({
    onSuccess: ({ deleted, bytes }) => {
      toast({
        title: `${deleted} candidate${deleted === 1 ? "" : "s"} deleted`,
        description: `All data and media files were erased${
          bytes > 0 ? ` (${formatFreed(bytes)} freed)` : ""
        }.`,
      });
      setSelectedIds(new Set());
      setDeleteTarget(null);
      onDeleteSuccess?.();
    },
    onError: (err) =>
      toast({ title: "Could not delete candidate data", description: err.message, variant: "destructive" }),
  });

  const archiveMutation = trpc.session.archiveMany.useMutation({
    onSuccess: ({ archived }) => {
      toast({
        title: `${archived} moved to History`,
        description: "Recordings and the transcript were deleted. Name and score were kept.",
      });
      setSelectedIds(new Set());
      onDeleteSuccess?.();
      void utils.session.listHistory.invalidate();
    },
    onError: (err) =>
      toast({ title: "Could not delete interview data", description: err.message, variant: "destructive" }),
  });

  // ── Handlers ──
  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "date" ? "desc" : "asc");
    }
    setPage(0);
  };

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const isFiltering =
    searchQuery.trim() || timeRange !== "ALL" || statusFilter !== "ALL";

  // ── Filter + Sort ──
  const debouncedSearch = useDebouncedValue(searchQuery.trim(), 300);
  const onQueryChange = server?.onQueryChange;
  useEffect(() => {
    onQueryChange?.({
      search: debouncedSearch,
      status: statusFilter,
      since: getTimeRangeCutoff(timeRange)?.toISOString() ?? null,
      sortKey: sortKey ?? "date",
      sortDir,
      page,
      pageSize,
    });
  }, [onQueryChange, debouncedSearch, statusFilter, timeRange, sortKey, sortDir, page, pageSize]);
  // A new search starts from the first page.
  useEffect(() => {
    setPage(0);
  }, [debouncedSearch]);

  const processedSessions = useMemo(() => {
    // Server mode: already searched, filtered, sorted and paged.
    if (server) return sessions;
    let result = sessions;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (s) =>
          sessionInterviewTitle(s).toLowerCase().includes(q) ||
          (s.participantName ?? "").toLowerCase().includes(q) ||
          (s.participantEmail ?? "").toLowerCase().includes(q),
      );
    }

    if (statusFilter !== "ALL") {
      result = result.filter((s) => s.status === statusFilter);
    }

    const cutoff = getTimeRangeCutoff(timeRange);
    if (cutoff) {
      result = result.filter(
        (s) => new Date(s.createdAt).getTime() >= cutoff.getTime(),
      );
    }

    if (sortKey) {
      result = [...result].sort((a, b) => {
        const aVal = getSortValue(a, sortKey);
        const bVal = getSortValue(b, sortKey);
        const cmp =
          typeof aVal === "number" && typeof bVal === "number"
            ? aVal - bVal
            : String(aVal).localeCompare(String(bVal));
        return sortDir === "asc" ? cmp : -cmp;
      });
    }

    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, searchQuery, statusFilter, timeRange, sortKey, sortDir, !!server]);

  // ── Pagination ──
  const totalRows = server ? server.total : processedSessions.length;
  const totalPages = server
    ? server.pageCount
    : Math.max(1, Math.ceil(processedSessions.length / pageSize));
  const safePage = server ? server.page : Math.min(page, totalPages - 1);
  const paginatedSessions = server
    ? processedSessions
    : processedSessions.slice(safePage * pageSize, (safePage + 1) * pageSize);

  // ── Multi-select ──
  const pageIds = paginatedSessions.map((s) => s.id);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageIds.some((id) => selectedIds.has(id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const id of pageIds) next.delete(id);
      } else {
        for (const id of pageIds) next.add(id);
      }
      return next;
    });
  };

  // ── Cell value renderer ──
  function getCellValue(session: SessionRow, key: string): JSX.Element | string {
    switch (key) {
      case "role": {
        const role = sessionJobRole(session);
        return (
          <span className="max-w-[160px] truncate font-medium" title={role}>
            {role}
          </span>
        );
      }
      case "participant":
        return <span>{session.participantName || "Anonymous"}</span>;
      case "email":
        return (
          <span className="text-muted-foreground">
            {session.participantEmail || "-"}
          </span>
        );
      case "status": {
        const review = session.mediaReviewStatus;
        const reviewLabel =
          review === "approved"
            ? "R1 Approved"
            : review === "declined"
              ? "R1 Rejected"
              : review === "set_aside"
                ? "R1 Put aside"
                : null;
        return (
          <span className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={session.status === "COMPLETED" ? "default" : "secondary"}
                className="whitespace-nowrap"
              >
                {session.status}
              </Badge>
              {session.integrityDoubtfulAt && (
                <Badge
                  variant="destructive"
                  className="whitespace-nowrap"
                  title={session.integrityDoubtfulRemark ?? "Marked doubtful"}
                >
                  Doubtful
                </Badge>
              )}
              {reviewLabel && (
                <Badge
                  variant="outline"
                  className={cn(
                    "whitespace-nowrap text-[10px]",
                    review === "approved" && "border-green-600 text-green-700",
                    review === "declined" && "border-red-600 text-red-700",
                    review === "set_aside" && "border-amber-600 text-amber-700",
                  )}
                >
                  {reviewLabel}
                </Badge>
              )}
            </span>
            {review === "declined" && session.rejectReason ? (
              <span className="line-clamp-1 max-w-[14rem] text-[10px] text-muted-foreground">
                {session.rejectReason}
              </span>
            ) : null}
            {review === "declined" && session.rejectTags && session.rejectTags.length > 0 ? (
              <span className="flex flex-wrap gap-0.5">
                {session.rejectTags.slice(0, 4).map((t) => (
                  <span
                    key={t}
                    className="rounded border border-red-600/25 px-1 text-[9px] text-muted-foreground"
                  >
                    {rejectTagLabel(t)}
                  </span>
                ))}
              </span>
            ) : null}
          </span>
        );
      }
      case "messages":
        return <span>{session._count.messages}</span>;
      case "duration":
        return (
          <span>
            {listDurationSeconds(session)
              ? `${Math.max(1, Math.round((listDurationSeconds(session) ?? 0) / 60))}m`
              : "-"}
          </span>
        );
      case "date":
        return (
          <span className="whitespace-nowrap">
            {new Date(session.createdAt).toLocaleString(undefined, {
              year: "numeric",
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        );
      default:
        return "-";
    }
  }

  // Frozen-left label and value for the interview column (when shown) or participant
  const frozenSortKey = frozenCol?.sortKey ?? "participant";
  const frozenLabel = frozenCol?.label ?? "Participant";

  function getFrozenCellContent(session: SessionRow): string {
    if (frozenCol?.key === "interview") {
      return sessionInterviewTitle(session);
    }
    return session.participantName || "Anonymous";
  }

  const [isExporting, setIsExporting] = useState(false);
  const handleExport = useCallback(async () => {
    let exportRows = processedSessions;
    if (server) {
      setIsExporting(true);
      try {
        exportRows = await server.fetchAll();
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
    }
    const visibleCols = [...(frozenCol ? [frozenCol] : []), ...dynamicColumns];
    const formatDate = (d: string | Date) =>
      new Date(d).toLocaleString(undefined, {
        year: "numeric", month: "numeric", day: "numeric",
        hour: "2-digit", minute: "2-digit",
      });
    const rows = exportRows.map((s) => {
      const record: Record<string, string | number | null> = {};
      for (const col of visibleCols) {
        switch (col.key) {
          case "interview": record[col.label] = sessionInterviewTitle(s); break;
          case "role": record[col.label] = sessionJobRole(s); break;
          case "participant": record[col.label] = s.participantName || "Anonymous"; break;
          case "email": record[col.label] = s.participantEmail || ""; break;
          case "status": record[col.label] = s.status; break;
          case "messages": record[col.label] = s._count.messages; break;
          case "duration": { const d = listDurationSeconds(s); record[col.label] = d ? `${Math.max(1, Math.round(d / 60))}m` : ""; break; }
          case "date": record[col.label] = formatDate(s.createdAt); break;
        }
      }
      return record;
    });
    exportToXlsx(rows, `sessions-${new Date().toISOString().slice(0, 10)}`);
  }, [processedSessions, server, frozenCol, dynamicColumns, toast]);

  return (
    <>
      {/* Filters row: search + status primary; time in Filters */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="relative min-w-[180px] flex-1">
          <Hugeicon icon={Search01Icon} className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            placeholder={searchPlaceholder}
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
          <SelectTrigger className="w-[150px]">
            <Hugeicon icon={CircleDotIcon} className="mr-2 h-4 w-4 text-muted-foreground" aria-hidden />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Status</SelectItem>
            <SelectItem value="COMPLETED">Completed</SelectItem>
            <SelectItem value="IN_PROGRESS">In Progress</SelectItem>
          </SelectContent>
        </Select>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="gap-2">
              <Hugeicon icon={FilterIcon} className="h-4 w-4" aria-hidden />
              Filters
              {timeRange !== "ALL" ? (
                <Badge variant="secondary" className="h-5 min-w-5 px-1.5">
                  1
                </Badge>
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-1.5 p-3">
            <p className="text-xs font-medium text-muted-foreground">Time</p>
            <Select
              value={timeRange}
              onValueChange={(v) => {
                setTimeRange(v);
                setPage(0);
              }}
            >
              <SelectTrigger className="w-full">
                <Hugeicon icon={Calendar01Icon} className="mr-2 h-4 w-4 text-muted-foreground" aria-hidden />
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
          </PopoverContent>
        </Popover>

        <Button variant="outline" onClick={() => void handleExport()} disabled={totalRows === 0 || isExporting}>
          <Hugeicon icon={Download01Icon} className="mr-2 h-4 w-4" aria-hidden />
          Export
        </Button>

        {selectedIds.size > 0 && (
          <>
            {canPerm("sessions.delete", false) && (<Button
              variant="outline"
              onClick={() => setConfirmArchive(true)}
              disabled={archiveMutation.isLoading || deleteMutation.isLoading}
            >
              {archiveMutation.isLoading ? (
                <Hugeicon icon={Loading03Icon} className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Hugeicon icon={Delete02Icon} className="mr-2 h-4 w-4" />
              )}
              Delete data ({selectedIds.size})
            </Button>)}
            {canPerm("sessions.delete", false) && (<Button
              variant="destructive"
              onClick={() => setConfirmDelete(true)}
              disabled={deleteMutation.isLoading}
            >
              {deleteMutation.isLoading ? (
                <Hugeicon icon={Loading03Icon} className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Hugeicon icon={Delete02Icon} className="mr-2 h-4 w-4" />
              )}
              Delete ({selectedIds.size})
            </Button>)}
            <Button
              variant="outline"
              className="border-foreground/50 hover:bg-foreground/5"
              onClick={() => setSelectedIds(new Set())}
            >
              <Hugeicon icon={Cancel01Icon} className="mr-1 h-4 w-4" />
              Cancel
            </Button>
          </>
        )}
      </div>

      {/* Table */}
      <div className="rounded-lg border">
        {!isLoading && paginatedSessions.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">
            {isFiltering ? emptyFilterMessage : emptyMessage}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto code-scrollbar">
              <Table ref={colTableRef} className="border-collapse">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {/* Frozen left: checkbox + first column */}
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
                          onClick={() => handleSort(frozenSortKey)}
                        >
                          {frozenLabel}
                          {sortKey === frozenSortKey ? (
                            sortDir === "asc" ? (
                              <Hugeicon icon={ArrowUp01Icon} className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <Hugeicon icon={ArrowDown01Icon} className="h-3.5 w-3.5" aria-hidden />
                            )
                          ) : (
                            <Hugeicon
                              icon={ArrowUpDownIcon}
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
                        label={col.label}
                        sortKey={col.sortKey}
                        activeKey={sortKey}
                        direction={sortDir}
                        onSort={handleSort}
                      />
                    ))}

                    {/* Frozen right: gear icon */}
                    <TableHead data-col="__settings" data-col-fixed className="sticky right-0 z-20 w-20 bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Column settings"
                          >
                            <Hugeicon icon={Settings01Icon} className="h-4 w-4 text-muted-foreground" aria-hidden />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-48 p-1">
                          <div className="max-h-[320px] overflow-y-auto code-scrollbar">
                            {activeColumns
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
                                  <Hugeicon
                                    icon={DragDropVerticalIcon}
                                    className="h-3.5 w-3.5 shrink-0 cursor-grab touch-none text-muted-foreground/50 active:cursor-grabbing"
                                    onPointerDown={(e) => handleGripPointerDown(col.key, e)}
                                  />
                                  <span
                                    className="flex-1 cursor-pointer select-none text-left"
                                    onClick={() => { if (!draggingCol) toggleColumn(col.key); }}
                                  >
                                    {col.label}
                                  </span>
                                  {visibleColumns.has(col.key) && (
                                    <Hugeicon icon={Tick01Icon} className="h-4 w-4 shrink-0 text-primary" />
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
                  {isLoading ? (
                    Array.from({ length: 5 }).map((_, idx) => (
                      <TableRow key={`skeleton-row-${idx}`}>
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
                            ) : col.key === "duration" || col.key === "messages" ? (
                              <Skeleton className="h-4 w-12 rounded" />
                            ) : (
                              <Skeleton className="h-4 w-28 rounded" />
                            )}
                          </TableCell>
                        ))}
                        <TableCell className="sticky right-0 z-10 w-20 bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                          <Skeleton className="h-6 w-14 rounded-md" />
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    paginatedSessions.map((session) => (
                    <TableRow
                      key={session.id}
                      className={rowClickable ? "cursor-pointer" : undefined}
                      data-state={
                        selectedIds.has(session.id) ? "selected" : undefined
                      }
                      onClick={
                        rowClickable
                          ? () => onSessionClick(session)
                          : undefined
                      }
                    >
                      {/* Frozen left: checkbox + first column value */}
                      <TableCell className="sticky left-0 z-10 bg-background shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                        <div className="flex items-center gap-3">
                          <div
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Checkbox
                              checked={selectedIds.has(session.id)}
                              onCheckedChange={() =>
                                toggleSelect(session.id)
                              }
                            />
                          </div>
                          <span className="font-medium">
                            {getFrozenCellContent(session)}
                          </span>
                        </div>
                      </TableCell>

                      {/* Dynamic columns */}
                      {dynamicColumns.map((col) => (
                        <TableCell key={col.key}>
                          {getCellValue(session, col.key)}
                        </TableCell>
                      ))}

                      {/* Frozen right: action */}
                      <TableCell
                        onClick={(e) => e.stopPropagation()}
                        className="sticky right-0 z-10 w-20 bg-background shadow-[-2px_0_5px_-2px_rgba(0,0,0,0.1)]"
                      >
                        <div className="flex items-center gap-1">
                          {rowClickable && session.status === "COMPLETED" ? (
                            <Hugeicon icon={ArrowRight01Icon} className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label="View session details"
                              title="View session details"
                              onClick={() => onSessionClick(session)}
                            >
                              <Hugeicon icon={ExternalLinkIcon} className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                            </Button>
                          )}
                          {canPerm("sessions.delete", false) && (<Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 hover:bg-destructive/10"
                            title="Delete candidate data and media"
                            aria-label="Delete candidate data and media"
                            onClick={() => setDeleteTarget(session)}
                          >
                            <Hugeicon icon={Delete02Icon} className="h-3.5 w-3.5 text-destructive" />
                          </Button>)}
                        </div>
                      </TableCell>
                    </TableRow>
                  )))}
                </TableBody>
              </Table>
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
                    <Hugeicon icon={ArrowLeft01Icon} className="h-4 w-4" />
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
                    <Hugeicon icon={ArrowRight01Icon} className="h-4 w-4" />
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
              Recordings, screenshots, and the transcript for {selectedIds.size} session
              {selectedIds.size > 1 ? "s" : ""} are removed from storage. The candidate
              name and score stay on the History tab.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                archiveMutation.mutate({ ids: Array.from(selectedIds) });
                setConfirmArchive(false);
              }}
            >
              Delete data
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Single-candidate delete confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this candidate&apos;s data?</AlertDialogTitle>
            <AlertDialogDescription>
              Deleting {deleteTarget?.participantName || deleteTarget?.participantEmail || "this candidate"}
              &apos;s data will also erase their media files. The session, transcript, candidate
              record and every recording, proctoring image and CV will be permanently removed from
              the database and server storage. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) deleteMutation.mutate({ ids: [deleteTarget.id] });
              }}
            >
              {deleteMutation.isPending ? "Deleting…" : "Confirm & delete"}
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
              all associated messages, candidate records and media files
              (recordings, images, CV) from the database and server storage.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                deleteMutation.mutate({ ids: Array.from(selectedIds) });
                setConfirmDelete(false);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
