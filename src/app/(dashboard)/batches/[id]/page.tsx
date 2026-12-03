"use client";

import { formatInstantDdMm } from "@/lib/date-time-picker";
import { ResizableDescription } from "@/components/batch/resizable-description";
import { AskAiButton } from "@/components/assistant/ask-ai-button";
import { useColumnResize } from "@/hooks/use-column-resize";
import { BulkCvGenerator, FlagsPopover } from "@/components/batch/bulk-cv-generator";
import { EditBatchDialog } from "@/components/batch/edit-batch-dialog";
import { SendInvitesDialog } from "@/components/batch/send-invites-dialog";
import { ExtendExpiryDialog } from "@/components/candidates/extend-expiry-dialog";
import { LeftFollowupAction } from "@/components/candidates/left-followup-action";
import { PhoneInput, cleanPhone } from "@/components/interview/candidate-form";
import { SessionStatusCell } from "@/components/sessions/session-table-cells";
import { formatSessionStatusLabel } from "@/lib/preflight";
import { decisionDisplay } from "@/lib/session-status-display";
import {
  CompletionNotifyPicker,
  readyCompletionNotifyMembers,
} from "@/components/interview/completion-notify-picker";
import { useOrg } from "@/components/org-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CompletionNotifyMember } from "@/lib/completion-notify";
import { parseCompletionNotifyMembers } from "@/lib/completion-notify";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import { exportToXlsx } from "@/lib/export-xlsx";
import { leftFollowupState, needsLeftFollowup } from "@/lib/left-followup";
import { isLinkExpired, needsFreshInviteLink } from "@/lib/session-link";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { motion } from "motion/react";
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  CalendarClock,
  CalendarDays,
  Check,
  Clock,
  Copy,
  Download,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Search,
  Send,
  Trash2,
  RotateCcw,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

type Status = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" | "ABANDONED" | "DISQUALIFIED";

type Filter = "all" | "pending" | "expired" | Status;

type BatchSession = {
  id?: string | null;
  status?: string | null;
  reportStatus?: string | null;
  startedAt?: string | null;
  createdAt?: string | null;
  completedAt?: string | null;
  interviewBeganAt?: string | null;
  lastHeartbeatAt?: string | null;
  lastActivityAt?: string | null;
  endReason?: string | null;
  preflightStep?: string | null;
} | null;

/** Same recruiter-facing Round 1 label as /sessions. */
function batchStatusLabel(session: BatchSession): string {
  return formatSessionStatusLabel(session);
}

function isInviteExpired(c: {
  expiresAt?: string | null;
  status: Status;
  completedAt?: string | null;
  session?: BatchSession;
}): boolean {
  if (c.completedAt) return false;
  return isLinkExpired({
    session: c.session ?? { status: c.status },
    expiresAt: c.expiresAt,
  });
}

function batchNeedsLivePoll(c: {
  status?: string | null;
  session?: BatchSession;
}): boolean {
  const st = c.session?.status ?? c.status ?? "NOT_STARTED";
  const report = c.session?.reportStatus;
  return (
    st === "NOT_STARTED" ||
    st === "IN_PROGRESS" ||
    report === "PENDING" ||
    report === "GENERATING"
  );
}

export default function BatchDetailPage() {
  const { id } = useParams<{ id: string }>();
  const colTableRef = useRef<HTMLTableElement>(null);
  const colResize = useColumnResize(colTableRef, "batch-candidates");
  const router = useRouter();
  const { toast } = useToast();
  const { currentOrg } = useOrg();
  const utils = trpc.useUtils();
  const batch = trpc.batch.getById.useQuery(
    { id },
    {
      staleTime: 10_000,
      refetchOnWindowFocus: true,
      refetchInterval: (data) => {
        const rows = (data as { candidates?: { status?: string; session?: BatchSession }[] } | undefined)
          ?.candidates;
        if (!rows?.length) return false;
        // Keep polling while anyone is pending / live / report generating so badges match /sessions.
        return rows.some((c) => batchNeedsLivePoll(c)) ? 20_000 : false;
      },
    },
  );
  const setAutoLeftFollowup = trpc.batch.setAutoLeftFollowup.useMutation({
    onSuccess: (r) => {
      void utils.batch.getById.invalidate({ id });
      toast({
        title: r.enabled ? "Auto follow-up on" : "Auto follow-up off",
        description: r.enabled
          ? "Left-early candidates will get the incomplete reminder automatically."
          : "Use Send follow-up manually when needed.",
      });
    },
    onError: (err) => toast({ title: "Failed", description: err.message, variant: "destructive" }),
  });

  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sendTo, setSendTo] = useState<string[] | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; email: string; phone: string } | null>(null);
  const [extendFor, setExtendFor] = useState<{ id: string; name: string; expiresAt: string | null } | null>(null);
  const [notifyMembers, setNotifyMembers] = useState<CompletionNotifyMember[]>([]);
  const [editBatchOpen, setEditBatchOpen] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const settings = batch.data?.settings as any;
    if (settings) {
      setNotifyMembers(parseCompletionNotifyMembers(settings.completionNotifyMembers));
    }
  }, [batch.data?.settings]);

  const updateSettings = trpc.batch.updateSettings.useMutation({
    onSuccess: () => {
      void utils.batch.getById.invalidate({ id });
      toast({ title: "Completion alerts saved" });
    },
    onError: (e) =>
      toast({ title: "Could not save alerts", description: e.message, variant: "destructive" }),
  });

  const updateContact = trpc.batch.updateContact.useMutation({
    onSuccess: () => {
      setEditing(null);
      void utils.batch.getById.invalidate({ id });
      toast({ title: "Contact updated" });
    },
    onError: (e) => toast({ title: "Could not update", description: e.message, variant: "destructive" }),
  });
  const deleteBatch = trpc.batch.delete.useMutation({
    onSuccess: () => router.push("/batches"),
    onError: (e) => toast({ title: "Could not delete", description: e.message, variant: "destructive" }),
  });
  const removeCandidate = trpc.batch.removeCandidate.useMutation({
    onSuccess: () => {
      void utils.batch.getById.invalidate({ id });
      toast({ title: "Candidate removed" });
    },
    onError: (e) => toast({ title: "Could not remove", description: e.message, variant: "destructive" }),
  });
  const removeCandidates = trpc.batch.removeCandidates.useMutation({
    onSuccess: (r) => {
      setSelected(new Set());
      void utils.batch.getById.invalidate({ id });
      toast({
        title: `Removed ${r.removed} candidate${r.removed === 1 ? "" : "s"}`,
        description: r.blocked ? `${r.blocked} already started — left in batch` : undefined,
      });
    },
    onError: (e) => toast({ title: "Could not remove", description: e.message, variant: "destructive" }),
  });

  const copyLink = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast({ title: "Link copied" });
  };

  const sendNewLink = trpc.candidate.sendNewLink.useMutation({
    onSuccess: (d) => {
      void utils.batch.getById.invalidate({ id });
      const delivery = d.delivery as
        | { email?: { status: string; error?: string }; whatsapp?: { status: string; error?: string } }
        | undefined;
      const parts: string[] = [];
      let fail = false;
      for (const [ch, label] of [["whatsapp", "WhatsApp"], ["email", "Email"]] as const) {
        const r = delivery?.[ch];
        if (!r) continue;
        if (r.status !== "sent") fail = true;
        parts.push(`${label}: ${r.status}${r.error ? ` (${r.error})` : ""}`);
      }
      const sent = parts.join(" · ");
      toast({
        title: fail ? "New link created, but some messages were not sent" : sent ? "New link sent" : "New link created",
        description: sent || "Copy the link to share it with the candidate.",
        variant: fail ? "destructive" : undefined,
        action: (
          <ToastAction altText="Copy link" onClick={() => void copyLink(d.inviteLink)}>
            Copy link
          </ToastAction>
        ),
      });
    },
    onError: (e) =>
      toast({ title: "Could not create a new link", description: e.message, variant: "destructive" }),
  });

  const sendLeftFollowups = trpc.batch.sendLeftFollowups.useMutation({
    onSuccess: (r) => {
      void utils.batch.getById.invalidate({ id });
      const parts = [
        r.sent ? `${r.sent} sent` : null,
        r.failed ? `${r.failed} failed` : null,
        r.skipped ? `${r.skipped} skipped` : null,
      ].filter(Boolean);
      toast({
        title: r.sent && !r.failed && !r.skipped ? "Follow-ups sent" : r.sent ? "Follow-ups partly sent" : "No follow-ups sent",
        description: [parts.join(" · "), r.firstError].filter(Boolean).join(". ") || undefined,
        variant: r.sent ? undefined : "destructive",
      });
    },
    onError: (e) => toast({ title: "Could not send follow-ups", description: e.message, variant: "destructive" }),
  });

  const candidates = useMemo(() => batch.data?.candidates ?? [], [batch.data]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => {
      if (filter === "pending" && (c.status === "COMPLETED" || c.status === "DISQUALIFIED")) return false;
      if (filter === "expired") {
        if (!isInviteExpired(c)) return false;
      } else if (filter !== "all" && filter !== "pending" && c.status !== filter) return false;
      if (!q) return true;
      return [c.name, c.email, c.phone, ...(c.profile?.techStack ?? [])].some((v) => v?.toLowerCase().includes(q));
    });
  }, [candidates, filter, search]);

  // Render one page of rows at a time (big batches made this table very long and slow).
  const BATCH_PAGE_SIZE = 50;
  const [rowPage, setRowPage] = useState(0);
  const rowPageCount = Math.max(1, Math.ceil(visible.length / BATCH_PAGE_SIZE));
  const safeRowPage = Math.min(rowPage, rowPageCount - 1);
  const pageRows = useMemo(
    () => visible.slice(safeRowPage * BATCH_PAGE_SIZE, (safeRowPage + 1) * BATCH_PAGE_SIZE),
    [visible, safeRowPage],
  );
  useEffect(() => {
    setRowPage(0);
  }, [filter, search]);

  if (batch.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (!batch.data) {
    return <p className="text-muted-foreground">{batch.error?.message ?? "Batch not found"}</p>;
  }

  const b = batch.data;
  const invited = candidates.filter((c) => c.emailStatus === "sent" || c.whatsappStatus === "sent").length;
  const unsentIds = candidates
    .filter((c) => c.emailStatus !== "sent" && c.whatsappStatus !== "sent")
    .map((c) => c.id);
  const expiredCount = candidates.filter((c) => isInviteExpired(c)).length;
  // Left early, link still valid, and the WhatsApp follow-up has not gone out for the current link.
  const followupPending = candidates.filter((c) => needsLeftFollowup(c, c.session));
  const allVisibleSelected = visible.length > 0 && visible.every((c) => selected.has(c.id));
  const recipients = (sendTo ?? [])
    .map((cid) => candidates.find((c) => c.id === cid))
    .filter((c): c is (typeof candidates)[number] => !!c);

  const exportRows = () =>
    exportToXlsx(
      candidates.map((c) => ({
        Name: c.name,
        Email: c.email ?? "",
        Phone: c.phone ?? "",
        Status: batchStatusLabel(c.session),
        "Tech stack": c.profile?.techStack.join(", ") ?? "",
        "Experience (yrs)": c.profile?.totalExperienceYears ?? "",
        "Email invite": c.emailStatus ?? "",
        "WhatsApp invite": c.whatsappStatus ?? "",
        "Started at": c.startedAt ?? "",
        "Completed at": c.completedAt ?? "",
        "Link expires": c.expiresAt ?? "",
        "Link expired": isInviteExpired(c) ? "Yes" : "",
        "Left-interview follow-up": (() => {
          const f = leftFollowupState(c, c.session);
          return f.sent ? "Sent" : c.status === "ABANDONED" ? "Not sent" : "";
        })(),
        "Interview link": c.inviteLink,
      })),
      b.name.replace(/[^\w-]+/g, "_"),
    );

  const stats: { label: string; value: number; filter: Filter }[] = [
    { label: "Candidates", value: b.counts.total, filter: "all" },
    { label: "Completed", value: b.counts.completed, filter: "COMPLETED" },
    { label: "In progress", value: b.counts.inProgress, filter: "IN_PROGRESS" },
    { label: "Not started", value: b.counts.notStarted, filter: "NOT_STARTED" },
    { label: "Left early", value: b.counts.abandoned, filter: "ABANDONED" },
    { label: "Link expired", value: expiredCount, filter: "expired" },
    { label: "Not finished", value: b.counts.total - b.counts.completed - b.counts.disqualified, filter: "pending" },
  ];

  return (
    // pb-12: keep the candidate list off the bottom edge of the page.
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <div className="space-y-4">
        <Link href="/batches" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          Batches
        </Link>
        <div className="flex flex-col gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-3xl font-bold">{b.name}</h1>
              {b.canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9"
                  title="Edit batch"
                  aria-label="Edit batch"
                  onClick={() => setEditBatchOpen(true)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              )}
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              <CalendarDays className="h-4 w-4" />
              Created {formatInstantDdMm(b.createdAt)} · {invited} of {b.counts.total} invited
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <AskAiButton
              prompt={`Inspect batch "${b.name}" (${id}) and summarize progress or help add/invite CVs.`}
              extraContext={{ batchId: id }}
            />
            <Button variant="outline" onClick={exportRows}>
              <Download className="mr-2 h-4 w-4" />
              Export
            </Button>
            {b.canEdit && (
              <Button variant="outline" onClick={() => setAddOpen(true)}>
                <UserPlus className="mr-2 h-4 w-4" />
                Add candidates
              </Button>
            )}
            {b.canEdit && unsentIds.length > 0 && (
              <Button variant="outline" onClick={() => setSendTo(unsentIds)}>
                <Send className="mr-2 h-4 w-4" />
                Send to unsent ({unsentIds.length})
              </Button>
            )}
            {b.canEdit && followupPending.length > 0 && (
              <Button
                variant="outline"
                disabled={sendLeftFollowups.isLoading}
                title="Send the WhatsApp message that lets them restart the interview from where they left"
                onClick={() => {
                  if (
                    !confirm(
                      `Send the left-interview follow-up on WhatsApp to ${followupPending.length} candidate${followupPending.length === 1 ? "" : "s"} who left early?`,
                    )
                  ) {
                    return;
                  }
                  sendLeftFollowups.mutate({ batchId: id, candidateIds: followupPending.map((c) => c.id) });
                }}
              >
                <MessageCircle className="mr-2 h-4 w-4" />
                Follow up left early ({followupPending.length})
              </Button>
            )}
            {b.canEdit && (
              <Button onClick={() => setSendTo(selected.size ? Array.from(selected) : candidates.map((c) => c.id))} disabled={!candidates.length}>
                <Send className="mr-2 h-4 w-4" />
                {selected.size ? `Send to ${selected.size} selected` : "Send to all"}
              </Button>
            )}
            {b.canRemoveCandidates && selected.size > 0 && (
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                disabled={removeCandidates.isLoading}
                onClick={() => {
                  const removable = candidates.filter(
                    (c) => selected.has(c.id) && c.status === "NOT_STARTED",
                  );
                  if (!removable.length) {
                    toast({
                      title: "Nothing to remove",
                      description: "Only candidates who have not started can be removed",
                      variant: "destructive",
                    });
                    return;
                  }
                  if (
                    !confirm(
                      `Remove ${removable.length} not-started candidate${removable.length === 1 ? "" : "s"} from this batch? Their interviews will be deleted.`,
                    )
                  ) {
                    return;
                  }
                  removeCandidates.mutate({
                    batchId: id,
                    candidateIds: removable.map((c) => c.id),
                  });
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Remove selected
              </Button>
            )}
            {b.canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More batch actions">
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setEditBatchOpen(true)}>
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit batch
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/interviews/new?tab=bulk">New batch</Link>
                  </DropdownMenuItem>
                  {b.canDelete && <DropdownMenuSeparator />}
                  {b.canDelete && <DropdownMenuItem
                    className="text-destructive"
                    onClick={() => {
                      if (confirm(`Delete "${b.name}" and all ${b.counts.total} interviews, sessions and results in it? This cannot be undone.`)) {
                        deleteBatch.mutate({ id });
                      }
                    }}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete batch
                  </DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        {/* Description and settings use the full page width (no empty right column). */}
        {(b.settings.roleDescription || b.canEdit) && (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)] lg:items-start">
            {b.settings.roleDescription ? (
              <ResizableDescription text={b.settings.roleDescription} storageId={`batch:${id}`} label="Role description" />
            ) : (
              <div className="hidden lg:block" />
            )}
            {b.canEdit && (
              <div className="flex items-start justify-between gap-3 rounded-lg border p-4">
                <div>
                  <Label className="text-sm">Auto follow-up on abandon</Label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    On by default. Candidates who leave early and have not come back after about 30 minutes get
                    interview_incomplete_reminder with the resume link (not sent if they finish); failures show on the candidate row for manual send.
                  </p>
                </div>
                <Switch
                  checked={!!b.autoLeftFollowup}
                  disabled={setAutoLeftFollowup.isLoading}
                  onCheckedChange={(enabled) => setAutoLeftFollowup.mutate({ batchId: id, enabled })}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {stats.map((s) => {
          const isSelected = filter === s.filter;
          return (
            <button
              key={s.label}
              type="button"
              onClick={() => setFilter(s.filter)}
              className={cn(
                "group relative rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/40 outline-none",
                isSelected ? "border-primary/40 ring-1 ring-primary/20" : "",
              )}
            >
              {isSelected && (
                <motion.div
                  layoutId="batch-stat-filter-active"
                  className="pointer-events-none absolute inset-0 rounded-xl border-2 border-primary bg-primary/5 shadow-xs"
                  transition={{ type: "spring", stiffness: 450, damping: 35 }}
                />
              )}
              <p className="relative z-10 text-2xl font-semibold tabular-nums">{s.value}</p>
              <p className="relative z-10 text-xs text-muted-foreground">{s.label}</p>
            </button>
          );
        })}
      </div>

      {b.canEdit && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Completion alerts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <CompletionNotifyPicker
              organizationId={currentOrg?.id ?? ""}
              value={notifyMembers}
              onChange={setNotifyMembers}
            />
            <Button
              size="sm"
              disabled={updateSettings.isLoading}
              onClick={() =>
                updateSettings.mutate({
                  batchId: id,
                  completionNotifyMembers: readyCompletionNotifyMembers(notifyMembers),
                })
              }
            >
              Save alert recipients
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Search name, email, skill…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {colResize.isCustom && (
              <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={colResize.reset}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Reset column widths
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <Table ref={colTableRef}>
              <TableHeader>
                <TableRow>
                  <TableHead data-col="__select" data-col-fixed className="w-8">
                    <Checkbox
                      checked={allVisibleSelected}
                      onCheckedChange={(v) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          for (const c of visible) {
                            if (v) next.add(c.id);
                            else next.delete(c.id);
                          }
                          return next;
                        })
                      }
                    />
                  </TableHead>
                  <TableHead data-col="candidate">Candidate</TableHead>
                  <TableHead data-col="profile">Profile</TableHead>
                  <TableHead data-col="interview">Interview</TableHead>
                  <TableHead data-col="messages">Messages</TableHead>
                  <TableHead data-col="__actions" data-col-fixed className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Checkbox
                        checked={selected.has(c.id)}
                        onCheckedChange={(v) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (v) next.add(c.id);
                            else next.delete(c.id);
                            return next;
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="min-w-[200px]">
                      <div className="flex items-center gap-2">
                        <p className="font-medium">{c.name}</p>
                        {!!c.profile?.reviewFlags?.length && <FlagsPopover flags={c.profile.reviewFlags} />}
                      </div>
                      <p className="text-xs text-muted-foreground">{c.email ?? "no email"}</p>
                      <p className="text-xs text-muted-foreground">{c.phone ?? "no phone"}</p>
                      {c.scheduledAt && (
                        <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-primary">
                          <Calendar className="h-3 w-3" />
                          {formatInstantDdMm(c.scheduledAt)}
                        </p>
                      )}
                      {c.expiresAt && !c.completedAt && (
                        <p className={cn("flex items-center gap-1 text-[11px]", isInviteExpired(c) ? "font-medium text-destructive" : "text-muted-foreground")}>
                          <Clock className="h-3 w-3" />
                          {isInviteExpired(c) ? "Expired" : "Expires"}{" "}
                          {formatInstantDdMm(c.expiresAt).split(",")[0]}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="min-w-[220px]">
                      {c.profile?.headline && <p className="text-sm">{c.profile.headline}</p>}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {(c.profile?.techStack ?? []).slice(0, 6).map((t) => (
                          <Badge key={t} variant="secondary" className="font-normal">
                            {t}
                          </Badge>
                        ))}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {[
                          c.profile?.totalExperienceYears != null ? `${c.profile.totalExperienceYears} yrs` : null,
                          c.profile?.projects.length ? `${c.profile.projects.length} projects` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </TableCell>
                    <TableCell className="min-w-[160px]">
                      {(() => {
                        const r1Finished =
                          c.status === "COMPLETED" || c.status === "DISQUALIFIED";
                        const decision = decisionDisplay(c.decisionStatus, r1Finished);
                        const linkExpired = isInviteExpired(c);
                        return (
                          <>
                            <SessionStatusCell
                              r1Label={batchStatusLabel(c.session)}
                              session={c.session}
                              linkExpired={linkExpired}
                            >
                              {decision ? (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "font-normal",
                                    c.decisionStatus === "approved" && "border-green-600 text-green-700",
                                    c.decisionStatus === "rejected" && "border-red-600 text-red-700",
                                    c.decisionStatus === "followup_sent" && "border-amber-600 text-amber-700",
                                  )}
                                >
                                  {decision.label}
                                </Badge>
                              ) : null}
                            </SessionStatusCell>
                            {b.canEdit && linkExpired && (
                              <button
                                type="button"
                                onClick={() => setExtendFor({ id: c.id, name: c.name, expiresAt: c.expiresAt })}
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                              >
                                <CalendarClock className="h-3 w-3" />
                                Extend expiry
                              </button>
                            )}
                          </>
                        );
                      })()}

                      <p className="mt-1 text-xs text-muted-foreground">
                        {c.questionCount} questions
                        {c.completedAt && ` · ${formatInstantDdMm(c.completedAt).split(",")[0]}`}
                        {c.durationSeconds ? ` · ${Math.round(c.durationSeconds / 60)} min` : ""}
                      </p>
                    </TableCell>
                    <TableCell className="min-w-[140px]">
                      <InviteState icon={Mail} status={c.emailStatus} at={c.emailSentAt} />
                      <InviteState icon={MessageCircle} status={c.whatsappStatus} at={c.whatsappSentAt} />
                      <div className="mt-1">
                        <LeftFollowupAction
                          candidateId={c.id}
                          candidate={c}
                          session={c.session}
                          variant="compact"
                          canSend={b.canEdit}
                        />
                      </div>
                      {c.lastSendError && (
                        <p className="mt-1 max-w-[220px] text-xs text-destructive" title={c.lastSendError}>
                          {c.lastSendError.slice(0, 90)}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {b.canEdit && isInviteExpired(c) ? (
                            <DropdownMenuItem onClick={() => setExtendFor({ id: c.id, name: c.name, expiresAt: c.expiresAt })}>
                              <CalendarClock className="mr-2 h-4 w-4" />
                              Extend expiry
                            </DropdownMenuItem>
                          ) : b.canEdit && needsFreshInviteLink({ session: c.session, expiresAt: c.expiresAt }) ? (
                            <DropdownMenuItem
                              disabled={sendNewLink.isLoading}
                              onClick={() => {
                                if (
                                  !confirm(
                                    "Send a new link? The old link will stop working and the old attempt stays in records.",
                                  )
                                ) {
                                  return;
                                }
                                sendNewLink.mutate({ candidateId: c.id });
                              }}
                            >
                              <Send className="mr-2 h-4 w-4" />
                              Send new link
                            </DropdownMenuItem>
                          ) : b.canEdit ? (
                            <DropdownMenuItem onClick={() => setSendTo([c.id])}>
                              <Send className="mr-2 h-4 w-4" />
                              Send link
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuItem onClick={() => void copyLink(c.inviteLink)}>
                            <Copy className="mr-2 h-4 w-4" />
                            Copy link
                          </DropdownMenuItem>
                          {c.sessionId && (
                            <DropdownMenuItem asChild>
                              <Link href={`/interviews/${c.interviewId}/results?session=${c.sessionId}`}>
                                <BarChart3 className="mr-2 h-4 w-4" />
                                View results
                              </Link>
                            </DropdownMenuItem>
                          )}
                          {b.canEdit && (
                            <>
                              <DropdownMenuItem asChild>
                                <Link href={`/interviews/${c.interviewId}/edit`}>
                                  <Pencil className="mr-2 h-4 w-4" />
                                  Review / refine questions
                                </Link>
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setEditing({ id: c.id, name: c.name, email: c.email ?? "", phone: c.phone ?? "" })}>
                                <Pencil className="mr-2 h-4 w-4" />
                                Edit contact
                              </DropdownMenuItem>
                              {c.status === "NOT_STARTED" && b.canRemoveCandidates && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="text-destructive focus:text-destructive"
                                    disabled={removeCandidate.isLoading}
                                    onClick={() => {
                                      if (
                                        !confirm(
                                          `Remove ${c.name} from this batch? Their interview will be deleted. This cannot be undone.`,
                                        )
                                      ) {
                                        return;
                                      }
                                      removeCandidate.mutate({ batchId: id, candidateId: c.id });
                                      setSelected((prev) => {
                                        const next = new Set(prev);
                                        next.delete(c.id);
                                        return next;
                                      });
                                    }}
                                  >
                                    <Trash2 className="mr-2 h-4 w-4" />
                                    Remove from batch
                                  </DropdownMenuItem>
                                </>
                              )}
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
                {!visible.length && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                      No candidates match.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {visible.length > BATCH_PAGE_SIZE && (
            <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-muted-foreground">
              <span>
                {safeRowPage * BATCH_PAGE_SIZE + 1}–{Math.min((safeRowPage + 1) * BATCH_PAGE_SIZE, visible.length)} of{" "}
                {visible.length}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRowPage((p) => Math.max(0, p - 1))}
                  disabled={safeRowPage === 0}
                  aria-label="Previous page"
                >
                  Previous
                </Button>
                <span>
                  {safeRowPage + 1} / {rowPageCount}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRowPage((p) => Math.min(rowPageCount - 1, p + 1))}
                  disabled={safeRowPage >= rowPageCount - 1}
                  aria-label="Next page"
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <SendInvitesDialog
        open={!!sendTo}
        onOpenChange={(o) => !o && setSendTo(null)}
        batchId={id}
        organizationId={currentOrg?.id}
        recipients={recipients.map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          phone: c.phone,
          scheduledAt: c.scheduledAt,
          expiresAt: c.expiresAt,
          emailStatus: c.emailStatus,
          whatsappStatus: c.whatsappStatus,
        }))}
        onSent={() => {
          setSelected(new Set());
          void utils.batch.getById.invalidate({ id });
        }}
      />

      {extendFor && (
        <ExtendExpiryDialog
          open
          onOpenChange={(o) => !o && setExtendFor(null)}
          candidateId={extendFor.id}
          candidateName={extendFor.name}
          expiresAt={extendFor.expiresAt}
          onExtended={() => void utils.batch.getById.invalidate({ id })}
          onExtendAndSend={() => {
            // Open the send dialog only once the list holds the new expiry.
            const cid = extendFor.id;
            void utils.batch.getById.invalidate({ id }).then(() => setSendTo([cid]));
          }}
        />
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add candidates to {b.name}</DialogTitle>
            <DialogDescription>
              Upload more CVs. New interviews reuse this batch&apos;s role settings. Send invite links after they are generated.
            </DialogDescription>
          </DialogHeader>
          <BulkCvGenerator
            existingBatchId={id}
            existingBatchName={b.name}
            compact
            onFinished={() => {
              setAddOpen(false);
              void utils.batch.getById.invalidate({ id });
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit contact</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Name</Label>
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Email</Label>
                <Input type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>WhatsApp phone (with country code)</Label>
                <PhoneInput
                  value={editing.phone}
                  onChange={(v) => setEditing({ ...editing, phone: v })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              disabled={!editing?.name.trim() || updateContact.isLoading}
              onClick={() =>
                editing &&
                updateContact.mutate({
                  candidateId: editing.id,
                  name: editing.name.trim(),
                  email: editing.email.trim() || null,
                  phone: cleanPhone(editing.phone.trim()) || null,
                })
              }
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {b.canEdit && (
        <EditBatchDialog
          open={editBatchOpen}
          onOpenChange={setEditBatchOpen}
          batchId={id}
          name={b.name}
          settings={b.settings}
          mode="full"
        />
      )}
    </div>
  );
}

function InviteState({ icon: Icon, status, at }: { icon: React.ElementType; status: string | null; at: string | null }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground" title={at ? formatInstantDdMm(at) : undefined}>
      <Icon className="h-3.5 w-3.5" />
      {status === "sent" ? (
        <Check className="h-3.5 w-3.5 text-green-600" />
      ) : status === "failed" ? (
        <X className="h-3.5 w-3.5 text-destructive" />
      ) : null}
      {status === "sent" ? "Sent" : status === "failed" ? "Failed" : status === "skipped" ? "Skipped" : "Not sent"}
    </p>
  );
}
