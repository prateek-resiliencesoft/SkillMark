/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { deliveryToast } from "@/components/messaging/delivery-toast";
import { AiRunHistory } from "@/components/ai/reasoning-timeline";
import { AskAiButton } from "@/components/assistant/ask-ai-button";
import { QuitEarlyBadge } from "@/components/candidates/quit-early-badge";
import { sessionStatusNote } from "@/lib/session-activity";
import { LIVE_POLL_MS } from "@/lib/live-poll";
import { dedupeStackedRecordingRows } from "@/lib/transcript/dedupe";
import { stripInternalCueText } from "@/lib/transcript/sanitize";
import { formatTranscriptForCopy } from "@/lib/transcript/format-copy";
import { getLanguage as getCodeLanguage } from "@/lib/code-languages";
import { CodeBlock } from "@/components/code-editor/code-block";
import { useOrg } from "@/components/org-provider";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { SessionErrorLogButton } from "@/components/session/session-error-log";
import { CvViewerPanel } from "@/components/session/cv-viewer-panel";
import { SessionRow, SessionsTable, type SessionsTableQuery } from "@/components/session/sessions-table";
import { ResizableSplit } from "@/components/ui/resizable-split";
import { CreateRoundTwoSheet } from "@/components/round-two/create-round-two-sheet";
import { RoundTabs } from "@/components/session/round-tabs";
import { RescheduleDisqualifiedButton } from "@/components/interview/reschedule-disqualified-dialog";
import { isOrgAdminRole } from "@/lib/disqualified-reschedule";
import { SessionRoundsProvider, useSessionRounds, useSessionRoundsCtx, type PlannerRequest } from "@/components/session/session-rounds";
import { NextRoundContent, NextRoundDecision } from "@/components/session/next-round-view";
import { AiRoundSheet } from "@/components/rounds/ai-round-sheet";
import { useRefreshRounds } from "@/hooks/use-refresh-rounds";
import { canAddNextRound, decisionLockReason } from "@/lib/rounds/model";
import { SessionRail, type JumpItem } from "@/components/session/session-rail";
import { RCard, RCardContent, RCardHeader, RCardTitle, ReportSection } from "@/components/report/report-section";
import { AddNextRoundDialog, NextRoundsPanel } from "@/components/rounds/next-rounds-panel";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { STRIKE_LABEL } from "@/lib/head-movement";
import {
  APPROVAL_NEXT_ROUND_PENDING,
  type DeclineChannelOutcome,
} from "@/lib/messaging/templates";
import { declineReasonText, previewRoundOutcomeWhatsapp } from "@/lib/messaging/round-outcome-whatsapp";
import {
  normalizeRejectTags,
  REJECT_TAG_PRESETS,
  rejectTagLabel,
} from "@/lib/reject-tags";
import { buildReportData } from "@/lib/report-data";
import { isReportStuck } from "@/lib/session-report-policy";
import { PdfBuilderDialog } from "@/components/report/pdf-builder-dialog";
import { IntegrityAssessmentCard } from "@/components/report/integrity-assessment-card";
import {
  ReportCoding,
  ReportHero,
  ReportIntegrity,
  ReportQuestions,
  ReportSkills,
  ReportStrengths,
  ReportSummary,
} from "@/components/report/session-report-view";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  BarChart3,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileDown,
  FileText,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  Monitor,
  MoreHorizontal,
  Settings2,
  ShieldAlert,
  SmilePlus,
  Sparkles,
  UserCheck,
  Users,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { responseErrorMessage } from "@/lib/fetch-json";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
interface QuestionEvaluation {
  question: string;
  score: number;
  evaluation: string;
  highlights?: string[];
  improvements?: string[];
}

interface ResearchFinding {
  question: string;
  summary: string;
  keyTopics?: { topic: string; details: string }[];
  dataPoints?: string[];
}

interface CodeEvaluation {
  snippetId?: string;
  snippetLabel?: string;
  language?: string;
  question?: string;
  candidateAnswer?: string;
  expectedApproach?: string;
  referenceCode?: string;
  whatWentWrong?: string[];
  levelNotes?: string;
  score?: number;
  evaluation?: string;
}

function WhatsappPreview({ label, text, collapsible = false }: { label: string; text: string; collapsible?: boolean }) {
  const body = (
    <>
      <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-muted-foreground">
        {text}
      </pre>
      <p className="text-[11px] text-muted-foreground">
        Sent on WhatsApp when the candidate has a phone with country code and WhatsApp is configured.
      </p>
    </>
  );
  if (collapsible) {
    return (
      <details className="group rounded-lg border bg-muted/40 p-2.5">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-foreground [&::-webkit-details-marker]:hidden">
          <MessageCircle className="h-3.5 w-3.5 shrink-0" />
          {label}
          <span className="ml-auto text-[11px] font-normal text-muted-foreground group-open:hidden">Show</span>
          <span className="ml-auto hidden text-[11px] font-normal text-muted-foreground group-open:inline">Hide</span>
        </summary>
        <div className="mt-2 space-y-1.5">{body}</div>
      </details>
    );
  }
  return (
    <div className="space-y-1.5 rounded-lg border bg-muted/40 p-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <MessageCircle className="h-3.5 w-3.5 shrink-0" />
        {label}
      </div>
      {body}
    </div>
  );
}

function MediaReviewActions({
  sessionId,
  candidateId,
  status,
  expiresAt,
  clearedAt,
  rejectReason,
  rejectTags,
  candidateName,
}: {
  sessionId: string;
  candidateId?: string | null;
  status?: string;
  expiresAt?: string | null;
  clearedAt?: string | null;
  rejectReason?: string | null;
  rejectTags?: string[] | null;
  candidateName?: string | null;
}) {
  const { toast } = useToast();
  const [declineOpen, setDeclineOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [customTag, setCustomTag] = useState("");
  const [deleteMedia, setDeleteMedia] = useState(false);
  const [approveChoice, setApproveChoice] = useState<"round2" | "later">("round2");
  const [reopenAsk, setReopenAsk] = useState(false);

  // Rounds of this candidate (from the session screen). Round 1 is locked once a round 2 exists.
  const rs = useSessionRoundsCtx();
  const refreshRounds = useRefreshRounds();
  const { can: canPerm } = useOrgPermissions();
  const canRoundTwo = canPerm("round2.manage", false) && !!rs?.canManage && !!candidateId;
  const rounds = rs?.rounds ?? [];
  const locked = decisionLockReason(rounds, 1);
  const r1Decision = rounds.find((r) => r.roundNumber === 1)?.decision ?? "none";
  const gate = rs?.data ? canAddNextRound(rounds) : null;

  const resetDeclineForm = () => {
    setReason("");
    setTags([]);
    setCustomTag("");
    setDeleteMedia(false);
  };

  const mutation = trpc.session.setMediaReview.useMutation({
    onSuccess: (data) => {
      refreshRounds();
      if (data.status === "approved" && "shortlistDeferred" in data && data.shortlistDeferred) {
        toast({ title: "Round 1 marked approved", description: "No message was sent." });
        setApproveOpen(false);
        return;
      }
      if (data.status === "declined" || data.status === "approved") {
        toast(
          deliveryToast(
            {
              email: "email" in data ? (data.email as DeclineChannelOutcome | undefined) : undefined,
              whatsapp: "whatsapp" in data ? (data.whatsapp as DeclineChannelOutcome | undefined) : undefined,
            },
            {
              title:
                data.status === "declined"
                  ? data.cleared
                    ? "Rejected — media cleared (scores kept)"
                    : "Rejected — media kept (scores kept)"
                  : "Approved — media kept",
            },
          ),
        );
        setDeclineOpen(false);
        setApproveOpen(false);
        resetDeclineForm();
        return;
      }
      toast({
        title: "Put aside — media auto-clears in 15 days",
      });
    },
    onError: (err) => {
      refreshRounds();
      toast({ title: "Failed", description: err.message, variant: "destructive" });
    },
  });
  const reopen = trpc.session.reopenReview.useMutation({
    onSuccess: () => {
      setReopenAsk(false);
      refreshRounds();
      toast({ title: "Round 1 reopened", description: "Messages already sent are not recalled." });
    },
    onError: (err) => {
      setReopenAsk(false);
      refreshRounds();
      toast({ title: "Couldn't reopen", description: err.message, variant: "destructive" });
    },
  });

  const draftMutation = trpc.session.draftRejectReason.useMutation({
    onSuccess: (data) => {
      setReason(data.reason);
      if (data.usedFallback) {
        toast({
          title: "Draft ready (AI busy)",
          description:
            "Used your text/tags locally. Add another key under Settings → AI and set Question generation priority so the next draft can failover.",
        });
        return;
      }
      toast({ title: "AI draft ready — edit if needed" });
    },
    onError: (err) => {
      toast({ title: "AI draft failed", description: err.message, variant: "destructive" });
    },
  });

  // The candidate can be approved from elsewhere (pipeline) while the session review is still pending.
  const reviewed = status ?? "pending";
  const current = reviewed === "pending" && r1Decision === "approved" ? "approved" : reviewed === "pending" && r1Decision === "rejected" ? "declined" : reviewed;
  const busy = mutation.isLoading || reopen.isLoading;
  const canAiDraft = Boolean(reason.trim() || tags.length > 0);
  const who = (candidateName ?? "").trim() || "Candidate";
  // WhatsApp previews: next_round_update_utility. The schedule/link version is sent once Round 2 is scheduled.
  const approvalLaterPreview = previewRoundOutcomeWhatsapp(who, { kind: "shortlisted", roundName: "Round 1", nextRound: "Round 2" });
  const approvalRoundTwoPreview = previewRoundOutcomeWhatsapp(who, {
    kind: "shortlisted",
    roundName: "Round 1",
    nextRound: "Round 2",
    meeting: { scheduledAt: "2026-12-15T05:30:00Z", link: "[Round 2 join link]" },
  })
    .replace("15 Dec 2026", "[date]")
    .replace("11:00 AM", "[time]");
  const declineWaPreview = previewRoundOutcomeWhatsapp(who, {
    kind: "declined",
    roundName: "Round 1",
    reason: declineReasonText(reason, tags.map((t) => rejectTagLabel(t))),
  });
  const togglePreset = (id: string) => {
    setTags((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : normalizeRejectTags([...prev, id]),
    );
  };

  const addCustomTag = () => {
    const next = normalizeRejectTags([...tags, customTag]);
    setTags(next);
    setCustomTag("");
  };

  return (
    <>
      <div className="space-y-3">
        {current === "approved" || current === "declined" ? (
          <div className="space-y-1">
            <p className={cn("text-sm font-medium", current === "approved" ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400")}>
              {current === "approved" ? "Approved" : "Declined"}
            </p>
            {clearedAt && <p className="text-xs text-muted-foreground">Media cleared.</p>}
            {current === "declined" && rejectReason ? <p className="line-clamp-3 text-xs text-muted-foreground">{rejectReason}</p> : null}
            {current === "declined" && rejectTags && rejectTags.length > 0 ? (
              <p className="text-xs text-muted-foreground">{rejectTags.map((t) => rejectTagLabel(t)).join(", ")}</p>
            ) : null}
          </div>
        ) : locked ? (
          // Round 2 was created before Round 1 got a decision (older data): only approving fits.
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Round 2 already exists but Round 1 has no decision yet.</p>
            <Button className="w-full" disabled={busy} onClick={() => mutation.mutate({ sessionId, action: "approved", deferShortlist: true })}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" /> : <UserCheck className="mr-1.5 h-4 w-4" />}
              Mark Round 1 approved
            </Button>
            <p className="text-xs text-muted-foreground">No message is sent.</p>
          </div>
        ) : (
          !clearedAt && (
            <div className="space-y-2">
              <p className={cn("text-sm", current === "set_aside" ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                {current === "set_aside" ? `Put aside${expiresAt ? ` until ${new Date(expiresAt).toLocaleDateString()}` : ""}` : "Waiting for your decision."}
              </p>
              <Button className="w-full" disabled={busy} onClick={() => setApproveOpen(true)}>
                {busy && mutation.variables?.action === "approved" ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <UserCheck className="mr-1.5 h-4 w-4" />
                )}
                Approve
              </Button>
              <div className={cn("grid gap-2", current === "set_aside" ? "grid-cols-1" : "grid-cols-2")}>
                {current !== "set_aside" && (
                  <Button variant="outline" disabled={busy} onClick={() => mutation.mutate({ sessionId, action: "set_aside" })}>
                    Put aside
                  </Button>
                )}
                <Button variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setDeclineOpen(true)}>
                  Decline
                </Button>
              </div>
            </div>
          )
        )}
        {current !== "pending" && !clearedAt && current !== "set_aside" ? (
          locked ? (
            <p className="text-xs text-muted-foreground">{locked}</p>
          ) : reopenAsk ? (
            <div className="space-y-2 rounded-md border p-2 text-xs">
              <p>Undo Round 1&apos;s decision? Messages already sent are not recalled.</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => reopen.mutate({ sessionId })}>
                  {reopen.isLoading && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />}
                  Undo decision
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setReopenAsk(false)}>
                  Keep
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" size="sm" className="w-full" disabled={busy} onClick={() => setReopenAsk(true)}>
              Reopen decision
            </Button>
          )
        ) : null}
        {current === "set_aside" && locked && <p className="text-xs text-muted-foreground">{locked}</p>}
        {current === "approved" && canRoundTwo && rs && gate?.ok && gate.roundNumber === 2 && (
          <Button className="w-full" onClick={() => rs.openPlanner({ kind: "choose", roundNumber: 2 })}>
            <Video className="mr-1.5 h-4 w-4" />
            {gate.replaces ? "Add round 2 again" : "Add round 2"}
          </Button>
        )}
        {current === "approved" && rs?.hasNextRounds && (
          <Button variant="outline" className="w-full" onClick={() => rs.setActive(Math.max(...rounds.map((r) => r.roundNumber)))}>
            View latest round
          </Button>
        )}
      </div>

      <Dialog
        open={approveOpen}
        onOpenChange={(open) => {
          setApproveOpen(open);
          if (open) setApproveChoice(canRoundTwo ? "round2" : "later");
        }}
      >
        {/* Header + scrolling body + sticky footer: the confirm button is always on screen. */}
        <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 pb-4 pt-6 pr-12">
            <DialogTitle>Approve candidate</DialogTitle>
            <DialogDescription>Choose what happens next, then press the button at the bottom.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4" role="radiogroup" aria-label="After approval">
            {(
              [
                ...(canRoundTwo ? [{
                  id: "round2" as const,
                  icon: Video,
                  title: "Create Round 2 now",
                  hint: "Approves Round 1 without messaging and opens the Round 2 planner. After scheduling you can send the shortlist notice with the join link.",
                  previewLabel: "WhatsApp if you send it after scheduling (preview)",
                  preview: approvalRoundTwoPreview,
                }] : []),
                {
                  id: "later" as const,
                  icon: UserCheck,
                  title: "Later — inform only",
                  hint: "Sends shortlist now. Join link comes when you schedule Round 2 later.",
                  previewLabel: "WhatsApp on inform only",
                  preview: approvalLaterPreview,
                },
              ]
            ).map((o) => {
              const selected = approveChoice === o.id;
              return (
                <div
                  key={o.id}
                  className={cn(
                    "space-y-2 rounded-lg border p-3 transition-colors",
                    selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/40",
                  )}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={busy}
                    onClick={() => setApproveChoice(o.id)}
                    className="flex w-full items-start gap-3 text-left"
                  >
                    <span
                      className={cn(
                        "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                        selected ? "border-primary bg-primary" : "border-muted-foreground/50",
                      )}
                    >
                      {selected && <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                        <o.icon className="h-4 w-4 shrink-0" />
                        {o.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{o.hint}</span>
                    </span>
                  </button>
                  <WhatsappPreview collapsible label={o.previewLabel} text={o.preview} />
                </div>
              );
            })}
          </div>
          <DialogFooter className="shrink-0 gap-2 border-t bg-background px-6 py-4 sm:gap-0">
            <Button variant="outline" disabled={busy} onClick={() => setApproveOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                if (approveChoice === "round2") {
                  // Close dialog then open sheet (Radix focus trap needs a tick).
                  setApproveOpen(false);
                  window.setTimeout(() => rs?.openPlanner({ kind: "manual", approveRound1: true }), 50);
                  return;
                }
                mutation.mutate({
                  sessionId,
                  action: "approved",
                  deferShortlist: false,
                  nextRoundDetails: APPROVAL_NEXT_ROUND_PENDING,
                });
              }}
            >
              {busy && mutation.variables?.action === "approved" ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : approveChoice === "round2" ? (
                <Video className="mr-1.5 h-4 w-4" />
              ) : (
                <UserCheck className="mr-1.5 h-4 w-4" />
              )}
              {approveChoice === "round2" ? "Approve & create Round 2" : "Approve & inform candidate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={declineOpen}
        onOpenChange={(open) => {
          setDeclineOpen(open);
          if (!open) resetDeclineForm();
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Reject candidate</DialogTitle>
            <DialogDescription>
              Optional note and tags. If a reason is filled, the candidate gets that reason in their
              rejection notice. Profile and scores stay. Media deletes only if you check the box
              below.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <WhatsappPreview
              label={
                reason.trim()
                  ? "WhatsApp message (with your reason)"
                  : "WhatsApp message the candidate will get on decline"
              }
              text={declineWaPreview}
            />
            <div className="space-y-1.5">
              <Label htmlFor="reject-reason" className="text-xs">
                Reason (optional)
              </Label>
              <Textarea
                id="reject-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Clear, polite note the candidate will read…"
                maxLength={1000}
                rows={5}
              />
              <div className="flex flex-wrap justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={!canAiDraft || busy || draftMutation.isLoading}
                  onClick={() =>
                    draftMutation.mutate({
                      sessionId,
                      draft: reason.trim() || undefined,
                      tags,
                    })
                  }
                >
                  {draftMutation.isLoading && !draftMutation.variables?.previousReason ? (
                    <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                  ) : null}
                  AI draft
                </Button>
                {reason.trim() ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs"
                    disabled={busy || draftMutation.isLoading}
                    onClick={() =>
                      draftMutation.mutate({
                        sessionId,
                        previousReason: reason.trim(),
                        tags,
                      })
                    }
                  >
                    {draftMutation.isLoading && draftMutation.variables?.previousReason ? (
                      <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                    ) : null}
                    Update reason
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Tags (optional)</Label>
              <div className="flex flex-wrap gap-1.5">
                {REJECT_TAG_PRESETS.map((p) => {
                  const on = tags.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => togglePreset(p.id)}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                        on
                          ? "border-red-600 bg-red-600/10 text-red-700"
                          : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-1.5">
                <Input
                  value={customTag}
                  onChange={(e) => setCustomTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomTag();
                    }
                  }}
                  placeholder="Custom tag"
                  maxLength={40}
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0"
                  disabled={!customTag.trim()}
                  onClick={addCustomTag}
                >
                  Add
                </Button>
              </div>
              {tags.filter((t) => !REJECT_TAG_PRESETS.some((p) => p.id === t)).length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {tags
                    .filter((t) => !REJECT_TAG_PRESETS.some((p) => p.id === t))
                    .map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                        className="rounded border border-red-600/30 px-1.5 text-[10px] text-red-700"
                      >
                        {t} ×
                      </button>
                    ))}
                </div>
              ) : null}
            </div>
            <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
              <Checkbox
                checked={deleteMedia}
                onCheckedChange={(v) => setDeleteMedia(v === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Also delete media files</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Removes recordings and uploaded media for this session only. Scores and candidate
                  profile stay.
                </span>
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDeclineOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() =>
                mutation.mutate({
                  sessionId,
                  action: "declined",
                  rejectReason: reason.trim() || undefined,
                  rejectTags: tags,
                  deleteMedia,
                })
              }
            >
              {busy && mutation.variables?.action === "declined" ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              ) : null}
              Confirm reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Reviewer-only "doubtful" mark + remark. Informational: doesn't affect scoring or status. Opened from the More menu. */
function DoubtfulMark({
  sessionId,
  doubtful,
  open,
  onOpenChange,
}: {
  sessionId: string;
  doubtful?: { at: string; remark: string; by: string | null } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [remark, setRemark] = useState("");

  useEffect(() => {
    if (open) setRemark(doubtful?.remark ?? "");
  }, [open, doubtful?.remark]);

  const mutation = trpc.session.setDoubtful.useMutation({
    onSuccess: (_d, vars) => {
      void utils.analysis.getSessionSummary.invalidate({ sessionId });
      void utils.session.listByInterview.invalidate();
      onOpenChange(false);
      toast({ title: vars.doubtful ? "Marked as doubtful" : "Doubtful mark removed" });
    },
    onError: (err) => {
      toast({ title: "Failed", description: err.message, variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark candidate as doubtful</DialogTitle>
          <DialogDescription>
            Flag a suspected cheater so the team knows before a manual round. Visible to your team only; it doesn&apos;t change
            the score or status.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
          placeholder="Remark, e.g. reading answers off screen, voice mismatch…"
          aria-label="Remark"
          maxLength={1000}
          rows={4}
        />
        <DialogFooter className="gap-2 sm:justify-between">
          {doubtful ? (
            <Button variant="ghost" disabled={mutation.isLoading} onClick={() => mutation.mutate({ sessionId, doubtful: false })}>
              Remove mark
            </Button>
          ) : (
            <span />
          )}
          <Button disabled={mutation.isLoading || !remark.trim()} onClick={() => mutation.mutate({ sessionId, doubtful: true, remark: remark.trim() })}>
            {mutation.isLoading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin motion-reduce:animate-none" />}
            {doubtful ? "Update remark" : "Mark doubtful"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function InterviewResults({
  interviewId,
  initialSessionId,
  onBack: externalOnBack,
}: {
  interviewId: string;
  initialSessionId?: string;
  onBack?: () => void;
}) {
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessionId ?? null,
  );
  const utils = trpc.useUtils();

  // Server-paged table: the server searches, filters, sorts and pages; we hold the query.
  const [tableQuery, setTableQuery] = useState<SessionsTableQuery>({
    search: "",
    status: "ALL",
    since: null,
    sortKey: "date",
    sortDir: "desc",
    page: 0,
    pageSize: 10,
  });
  const listInput = useMemo(
    () => ({
      interviewId,
      search: tableQuery.search || undefined,
      status: tableQuery.status as "ALL",
      since: tableQuery.since,
      sortKey: tableQuery.sortKey,
      sortDir: tableQuery.sortDir,
    }),
    [interviewId, tableQuery.search, tableQuery.status, tableQuery.since, tableQuery.sortKey, tableQuery.sortDir],
  );
  // The list and stats are only on screen when no session is open.
  const showList = !selectedSessionId;
  const sessions = trpc.session.listByInterview.useQuery(
    { ...listInput, page: tableQuery.page, pageSize: tableQuery.pageSize },
    {
      enabled: showList,
      keepPreviousData: true,
      refetchInterval: (data) => (data?.hasLive ? LIVE_POLL_MS : false),
    },
  );
  const insights = trpc.analysis.getInterviewInsights.useQuery({ interviewId }, { enabled: showList });
  const fetchAllSessions = useCallback(async () => {
    const res = await utils.session.listByInterview.fetch({ ...listInput, page: 0, pageSize: 100, all: true });
    // `all` is honoured page by page on this DB-paged list: walk the pages.
    const rows = [...res.sessions];
    for (let p = 1; p < res.pageCount && rows.length < 5000; p++) {
      const next = await utils.session.listByInterview.fetch({ ...listInput, page: p, pageSize: 100 });
      rows.push(...next.sessions);
    }
    return rows as SessionRow[];
  }, [utils, listInput]);

  if (selectedSessionId) {
    return (
      <SessionDetail
        sessionId={selectedSessionId}
        onBack={() => {
          if (externalOnBack) {
            externalOnBack();
          } else {
            setSelectedSessionId(null);
          }
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="flex items-center gap-4 p-6">
            <Users className="h-8 w-8 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Total Sessions</p>
              <p className="text-2xl font-bold">
                {insights.data?.totalSessions ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-6">
            <UserCheck className="h-8 w-8 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Participants</p>
              <p className="text-2xl font-bold">
                {insights.data?.totalParticipants ?? 0}
              </p>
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
        <Card>
          <CardContent className="flex items-center gap-4 p-6">
            <BarChart3 className="h-8 w-8 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Top Themes</p>
              <p className="text-lg font-bold">
                {insights.data?.topThemes?.length ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Sessions Table */}
      <SessionsTable
        sessions={(sessions.data?.sessions ?? []) as SessionRow[]}
        isLoading={sessions.isLoading}
        server={{
          total: sessions.data?.total ?? 0,
          page: sessions.data?.page ?? tableQuery.page,
          pageCount: sessions.data?.pageCount ?? 1,
          onQueryChange: setTableQuery,
          fetchAll: fetchAllSessions,
        }}
        onSessionClick={(s) => setSelectedSessionId(s.id)}
        onDeleteSuccess={() => {
          utils.session.listByInterview.invalidate({ interviewId });
          utils.analysis.getInterviewInsights.invalidate({ interviewId });
        }}
        emptyMessage="No sessions yet. Share the interview link to start collecting responses."
      />

      {/* Themes */}
      {insights.data?.topThemes && insights.data.topThemes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Top Themes</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {insights.data.topThemes.map(([theme, count]) => (
                <Badge key={theme} variant="outline" className="text-sm">
                  {theme} ({count})
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/**
 * Session report plus an optional CV panel docked on the right (about 58 / 42 by default,
 * resizable up to 75%). The report stays mounted when the panel opens, so nothing resets.
 */
function SessionDetail({
  sessionId,
  onBack,
}: {
  sessionId: string;
  onBack: () => void;
}) {
  // Same query key as the body's, so this is served from the cache (no extra request).
  const summary = trpc.analysis.getSessionSummary.useQuery({ sessionId });
  const [cvOpen, setCvOpen] = useState(false);
  const candidateId = summary.data?.candidateId ?? null;
  const candidateName = summary.data?.participantName ?? null;
  const { can: canPerm } = useOrgPermissions();
  const canRounds = canPerm("round2.manage", false);

  // The CV belongs to one candidate: close it when switching to another session.
  useEffect(() => setCvOpen(false), [sessionId]);

  // One planner host for the whole screen. It sits outside the swapped round content, so a sheet
  // never unmounts when the rounds refetch or the selected round changes.
  const [planner, setPlanner] = useState<PlannerRequest | null>(null);
  useEffect(() => setPlanner(null), [sessionId]);
  const rounds = useSessionRounds({
    sessionId,
    candidateId,
    candidateName,
    round1SessionStatus: summary.data?.status,
    enabled: canRounds,
    openPlanner: setPlanner,
  });
  const closePlanner = () => {
    setPlanner(null);
    rounds.refreshRounds();
  };
  const activeRound = rounds.active >= 2 ? rounds.rounds.find((r) => r.roundNumber === rounds.active) ?? null : null;
  const showTabs = canRounds && rounds.hasNextRounds;

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-3 no-print">
      <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        Back to Results
      </Button>
      {candidateId && (
        <Button
          variant={cvOpen ? "secondary" : "outline"}
          onClick={() => setCvOpen((v) => !v)}
          aria-pressed={cvOpen}
          title={cvOpen ? "Hide the candidate's CV" : "Show the candidate's CV beside the report"}
        >
          <FileText className="mr-2 h-4 w-4" />
          {cvOpen ? "Hide CV" : "Show CV"}
        </Button>
      )}
    </div>
  );

  return (
    <SessionRoundsProvider value={rounds}>
      {candidateId && planner?.kind === "choose" && (
        <AddNextRoundDialog
          open
          onOpenChange={(o) => !o && closePlanner()}
          candidateId={candidateId}
          candidateName={candidateName}
          sessionId={sessionId}
          roundNumber={planner.roundNumber}
        />
      )}
      <CreateRoundTwoSheet
        open={planner?.kind === "manual"}
        onOpenChange={(o) => !o && closePlanner()}
        sessionId={sessionId}
        candidateId={candidateId ?? undefined}
        candidateName={candidateName}
        approveRound1={planner?.kind === "manual" && !!planner.approveRound1}
        resumeRoundTwoId={planner?.kind === "manual" ? planner.roundTwoId ?? null : null}
      />
      {candidateId && (
        <AiRoundSheet
          open={planner?.kind === "ai"}
          onOpenChange={(o) => !o && closePlanner()}
          candidateId={candidateId}
          candidateName={candidateName}
          roundId={planner?.kind === "ai" ? planner.roundId : null}
        />
      )}
      <ResizableSplit
        open={cvOpen && !!candidateId}
        storageKey="resiliencesoft-interview-ai:session-cv-panel-pct:v2"
        defaultPanelPct={42}
        minPanelPct={28}
        maxPanelPct={75}
        panel={
          candidateId ? (
            <CvViewerPanel key={candidateId} candidateId={candidateId} candidateName={candidateName} onClose={() => setCvOpen(false)} />
          ) : null
        }
      >
        {activeRound ? (
          <div className="space-y-6">
            {toolbar}
            {showTabs && <RoundTabs state={rounds} />}
            <div className={cn("grid gap-6", !cvOpen ? "xl:grid-cols-[minmax(0,1fr)_16rem]" : "lg:grid-cols-[minmax(0,1fr)_13rem]")}>
              <div className="min-w-0 space-y-6">
                <div id="report-round-next" className="scroll-mt-4">
                  <NextRoundContent round={activeRound} />
                </div>
                {candidateId && (
                  <ReportSection id="all-rounds" title="All rounds">
                    <NextRoundsPanel candidateId={candidateId} candidateName={candidateName} showDecisions={false} onOpenRound={rounds.setActive} />
                  </ReportSection>
                )}
              </div>
              <SessionRail
                className={cn("order-first", !cvOpen ? "xl:sticky xl:top-4 xl:order-none xl:self-start" : "lg:sticky lg:top-4 lg:order-none lg:self-start")}
                decision={<NextRoundDecision round={activeRound} />}
                jump={[
                  { id: "round-next", label: `Round ${activeRound.roundNumber}` },
                  ...(candidateId ? [{ id: "all-rounds", label: "All rounds" }] : []),
                ]}
              />
            </div>
          </div>
        ) : (
          <SessionDetailBody
            sessionId={sessionId}
            onBack={onBack}
            cvOpen={cvOpen}
            onToggleCv={() => setCvOpen((v) => !v)}
            roundTabs={showTabs ? <RoundTabs state={rounds} /> : null}
          />
        )}
      </ResizableSplit>
    </SessionRoundsProvider>
  );
}

function SessionDetailBody({
  sessionId,
  onBack,
  cvOpen,
  onToggleCv,
  roundTabs,
}: {
  sessionId: string;
  onBack: () => void;
  cvOpen: boolean;
  onToggleCv: () => void;
  /** Round switcher, shown under the toolbar (same place as on the other rounds). */
  roundTabs?: ReactNode;
}) {
  const { toast } = useToast();
  const { currentOrg } = useOrg();
  const { can: canPerm } = useOrgPermissions();
  // Approve / reject / doubtful need "Manage decisions" (server enforces the same).
  const canDecide = canPerm("decisions.manage");
  const [autoWaitUntil, setAutoWaitUntil] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const summary = trpc.analysis.getSessionSummary.useQuery(
    { sessionId },
    {
      refetchInterval: (data) => {
        const row = data as {
          summary?: string | null;
          status?: string | null;
          reportStatus?: string | null;
          insights?: { captureFailure?: unknown } | null;
        } | undefined;
        if (!row || row.summary) return false;
        if (row.status !== "COMPLETED" && row.status !== "ABANDONED") return false;
        if (row.insights && typeof row.insights === "object" && row.insights.captureFailure) return false;
        const rs = row.reportStatus;
        if (rs === "PENDING" || rs === "GENERATING") return 8_000;
        if (autoWaitUntil > Date.now()) return 8_000;
        return false;
      },
    },
  );
  const completeSession = trpc.session.complete.useMutation();
  const [generating, setGenerating] = useState(false);
  const [retranscribing, setRetranscribing] = useState(false);
  const [showRetranscribeConfirm, setShowRetranscribeConfirm] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [errorLogOpen, setErrorLogOpen] = useState(false);
  const [doubtfulOpen, setDoubtfulOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(true);
  const [transcriptCopied, setTranscriptCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pdfCapture, setPdfCapture] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  const [audioCanPlay, setAudioCanPlay] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [audioFailReason, setAudioFailReason] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState("");
  const [exportPercent, setExportPercent] = useState(0);
  const reportRef = useRef<HTMLDivElement>(null);

  const handleGenerateSummary = useCallback(async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/ai/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, organizationId: currentOrg?.id }),
      });
      if (!res.ok) {
        throw new Error(
          await responseErrorMessage(res, {
            timeoutMessage: "Report generation is taking too long. It may still finish — refresh in a minute.",
          }),
        );
      }
      await summary.refetch();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to generate summary";
      toast({
        title: "Summary generation failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setGenerating(false);
    }
  }, [sessionId, summary, currentOrg?.id, toast]);

  const handleRequestReport = useCallback(() => {
    // Ask to end first only when the candidate's tab is really still live.
    const hb = summary.data?.lastHeartbeatAt ? new Date(summary.data.lastHeartbeatAt).getTime() : 0;
    const live = summary.data?.status === "IN_PROGRESS" && Date.now() - hb < 60_000;
    if (live) {
      setShowEndConfirm(true);
    } else {
      handleGenerateSummary();
    }
  }, [summary.data?.status, summary.data?.lastHeartbeatAt, handleGenerateSummary]);

  const handleConfirmEndAndGenerate = useCallback(async () => {
    try {
      await completeSession.mutateAsync({ id: sessionId });
      // The server builds the report itself now; just wait for it.
      setAutoWaitUntil(Date.now() + 3 * 60_000);
      await summary.refetch();
    } catch {
      toast({ title: "Failed to end interview", variant: "destructive" });
      return;
    }
  }, [sessionId, completeSession, summary, toast]);

  // Automatic report in progress (server-side): show progress and poll.
  const reportStatus = summary.data?.reportStatus ?? null;
  const hasCaptureFailure = !!(
    summary.data?.insights &&
    typeof summary.data.insights === "object" &&
    (summary.data.insights as { captureFailure?: unknown }).captureFailure
  );
  const reportPending =
    !!summary.data &&
    !summary.data.summary &&
    !hasCaptureFailure &&
    (summary.data.status === "COMPLETED" || summary.data.status === "ABANDONED") &&
    (((reportStatus === "PENDING" || reportStatus === "GENERATING") &&
      !isReportStuck(summary.data, nowTick)) ||
      autoWaitUntil > nowTick);
  const reportFailed = reportStatus === "FAILED" && !reportPending;
  // Tick only for stuck-report UI; refetch is handled by the query interval above.
  useEffect(() => {
    if (!reportPending) return;
    const t = setInterval(() => setNowTick(Date.now()), 8_000);
    return () => clearInterval(t);
  }, [reportPending]);

  const handleRetranscribe = useCallback(async () => {
    setRetranscribing(true);
    try {
      const res = await fetch("/api/session/retranscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Re-transcribe failed");
      await summary.refetch();
      toast({
        title: "Transcript rebuilt from recording",
        description:
          body.summary === "scored"
            ? `${body.candidateLines} candidate answers added. Report updated.`
            : `${body.candidateLines} candidate answers added. Generate the report again if it didn't update.`,
      });
    } catch (err) {
      toast({
        title: "Re-transcribe failed",
        description: err instanceof Error ? err.message : "Re-transcribe failed",
        variant: "destructive",
      });
    } finally {
      setRetranscribing(false);
    }
  }, [sessionId, summary, toast]);

  // Auto-generate report for completed sessions that have no summary yet
  const autoTriggered = useRef(false);
  useEffect(() => {
    if (
      !autoTriggered.current &&
      !summary.isLoading &&
      summary.data &&
      summary.data.status === "COMPLETED" &&
      !summary.data.summary &&
      !reportPending &&
      !(summary.data.insights as { captureFailure?: unknown } | null)?.captureFailure &&
      summary.data.messages.length > 0
    ) {
      autoTriggered.current = true;
      handleGenerateSummary();
    }
  }, [summary.isLoading, summary.data, reportPending, handleGenerateSummary]);

  const handleExportPDF = useCallback(async () => {
    if (!reportRef.current) return;

    const participant =
      summary.data?.participantName ||
      summary.data?.participantEmail ||
      "anonymous";
    const title = summary.data?.interviewTitle || "interview";
    const fileName = `${title.replace(/\s+/g, "_")}_${participant.replace(/\s+/g, "_")}_report.pdf`;

    // Let user choose save location first (Chrome/Edge)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let fileHandle: any = null;
    try {
      if ("showSaveFilePicker" in window) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fileHandle = await (window as any).showSaveFilePicker({
          suggestedName: fileName,
          types: [
            {
              description: "PDF Document",
              accept: { "application/pdf": [".pdf"] },
            },
          ],
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }

    setExporting(true);
    setExportPercent(0);
    setExportProgress("Preparing...");
    setPdfCapture(true);
    await new Promise((r) => setTimeout(r, 150));

    // Yield to let the browser paint before each heavy stage
    const paint = () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );

    // Animate progress during the slow html2canvas phase
    let animPct = 5;
    const timer = setInterval(() => {
      animPct += (75 - animPct) * 0.04;
      setExportPercent(Math.round(animPct));
    }, 200);

    try {
      setExportProgress("Rendering...");
      setExportPercent(5);
      await paint();

      const { jsPDF } = await import("jspdf");
      const { captureElementForPdf, pageSlicesForCanvas, sliceToJpeg } = await import("@/lib/report-pdf");

      // Size-capped capture (one huge canvas came back solid black on long reports).
      const canvas = await captureElementForPdf(reportRef.current, 2);
      clearInterval(timer);

      setExportProgress("Building PDF...");
      setExportPercent(80);
      await paint();

      const imgWidth = 190;
      const pageHeight = 277;
      const pxPerMm = canvas.width / imgWidth;
      const slices = pageSlicesForCanvas(reportRef.current, canvas, pageHeight * pxPerMm);

      setExportPercent(90);
      await paint();

      // One image slice per page instead of the whole report image on every page.
      const pdf = new jsPDF("p", "mm", "a4");
      slices.forEach(([start, end], idx) => {
        if (idx > 0) pdf.addPage();
        const { data, height } = sliceToJpeg(canvas, start, end);
        pdf.addImage(data, "JPEG", 10, 10, imgWidth, height / pxPerMm);
      });
      canvas.width = 0;
      canvas.height = 0;

      setExportProgress("Saving...");
      setExportPercent(95);
      await paint();

      if (fileHandle) {
        const writable = await fileHandle.createWritable();
        await writable.write(pdf.output("blob"));
        await writable.close();
      } else {
        pdf.save(fileName);
      }
      setExportPercent(100);
    } catch (err) {
      console.error("PDF export failed:", err);
      toast({
        title: "PDF export failed",
        description: err instanceof Error ? err.message : "Could not build the PDF",
        variant: "destructive",
      });
    } finally {
      clearInterval(timer);
      setPdfCapture(false);
      setExporting(false);
      setExportProgress("");
      setExportPercent(0);
    }
  }, [summary.data, toast]);

  // Parse insights data
  const insightsData = summary.data?.insights as
    | {
        keyInsights?: string[];
        criteriaEvaluations?: {
          name: string;
          score: number;
          reasoning: string;
        }[];
        questionEvaluations?: QuestionEvaluation[];
        researchFindings?: ResearchFinding[];
        codeEvaluations?: CodeEvaluation[];
        captureFailure?: { reason: string; recordingAvailable?: boolean } | null;
        transcriptSource?: string;
        toneAnalysis?: {
          overall?: string;
          details?: string;
          segments?: {
            question: string;
            tone: string;
            confidence: string;
            notes: string;
          }[];
        };
      }
    | string[]
    | null;
  const keyInsights = Array.isArray(insightsData)
    ? insightsData
    : (insightsData?.keyInsights ?? []);
  const criteriaEvaluations = Array.isArray(insightsData)
    ? []
    : (insightsData?.criteriaEvaluations ?? []);
  const questionEvaluations: QuestionEvaluation[] = Array.isArray(insightsData)
    ? []
    : (insightsData?.questionEvaluations ?? []);
  const researchFindings: ResearchFinding[] = Array.isArray(insightsData)
    ? []
    : (insightsData?.researchFindings ?? []);
  const codeEvaluations: CodeEvaluation[] = Array.isArray(insightsData)
    ? []
    : (insightsData?.codeEvaluations ?? []);
  const toneAnalysis = Array.isArray(insightsData)
    ? null
    : (insightsData?.toneAnalysis ?? null);
  const captureFailure = Array.isArray(insightsData)
    ? null
    : (insightsData?.captureFailure ?? null);
  const transcriptFromRecording =
    !Array.isArray(insightsData) && insightsData?.transcriptSource === "recording";
  const canRetranscribe = !!summary.data?.audioRecordingUrl;
  const statusNote = sessionStatusNote(summary.data?.status, (summary.data as { endReason?: string | null } | undefined)?.endReason);

  const sentimentData = summary.data?.sentiment as {
    overall?: string;
    details?: string;
  } | null;

  const antiCheatingLog = (summary.data?.antiCheatingLog ?? []) as {
    type: string;
    timestamp: number;
    detail?: string;
    imageUrl?: string;
    imagePath?: string;
    screenImageUrl?: string;
    screenImagePath?: string;
    displayInfo?: {
      count: number;
      capturedSharedOnly?: boolean;
      screens?: { label?: string; width: number; height: number; isPrimary?: boolean }[];
    };
    evidence?: {
      type: string;
      when: string;
      whatDetected: string;
      strikeNumber: number;
      displaysSummary: string;
      evidenceAttached: string;
    };
    narrative?: string;
  }[];
  const strikeEvents = antiCheatingLog;

  const hasReport = !!(
    summary.data?.summary ||
    criteriaEvaluations.length > 0 ||
    questionEvaluations.length > 0 ||
    researchFindings.length > 0 ||
    keyInsights.length > 0 ||
    (summary.data?.themes && summary.data.themes.length > 0)
  );

  const report = useMemo(() => buildReportData(summary.data), [summary.data]);
  const hasCodeSnippets = (summary.data?.messages ?? []).some((m: { contentType?: string }) => m.contentType === "CODE");
  const jump = [
    report.summary && { id: "summary", label: "Summary" },
    (report.strengths.length > 0 || report.concerns.length > 0) && { id: "strengths", label: "Strengths and concerns" },
    report.criteria.length > 0 && { id: "skills", label: "Skills and competencies" },
    report.coding.length > 0 && { id: "coding", label: "Coding round" },
    report.questions.length > 0 && { id: "questions", label: "Question by question" },
    { id: "integrity", label: "Integrity and anti-cheat" },
    hasCodeSnippets && { id: "snippets", label: "Code snippets" },
    !!summary.data?.audioRecordingUrl && { id: "recording", label: "Recording" },
    { id: "transcript", label: "Transcript" },
  ].filter((j): j is JumpItem => !!j);
  const transcriptMessages = useMemo(() => {
    const msgs = (summary.data?.messages ?? []) as {
      id: string;
      role: string;
      content: string;
      contentType?: string;
      transcription?: string | null;
      timestamp?: string;
    }[];
    const sorted = msgs
      .filter((m) => m.contentType !== "WHITEBOARD" && m.contentType !== "CODE")
      // Hide relay-internal cues ([CODE_UPDATE] …) that older sessions stored as chat lines.
      .map((m) => ({ ...m, content: stripInternalCueText(String(m.content ?? "")) }))
      .filter((m) => m.content.trim())
      .slice()
      .sort((a, b) => {
        const ta = new Date(a.timestamp ?? 0).getTime();
        const tb = new Date(b.timestamp ?? 0).getTime();
        if (ta !== tb) return ta - tb;
        return String(a.id ?? "").localeCompare(String(b.id ?? ""));
      });
    return dedupeStackedRecordingRows(sorted);
  }, [summary.data?.messages]);
  const [pdfBuilderOpen, setPdfBuilderOpen] = useState(false);

  const copyTranscript = useCallback(async () => {
    const text = formatTranscriptForCopy(transcriptMessages, {
      interviewTitle: summary.data?.interviewTitle,
      candidateName: summary.data?.participantName,
    });
    try {
      await navigator.clipboard.writeText(text);
      setTranscriptCopied(true);
      setTimeout(() => setTranscriptCopied(false), 2000);
      toast({ title: "Transcript copied", description: `${transcriptMessages.length} messages` });
    } catch {
      toast({ title: "Could not copy transcript", variant: "destructive" });
    }
  }, [transcriptMessages, summary.data?.interviewTitle, summary.data?.participantName, toast]);

  const formatMsgTime = (ts?: string) => {
    if (!ts) return "";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  };

  return (
    <div className="space-y-6">
      {statusNote && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground no-print">
          <QuitEarlyBadge session={summary.data as { status?: string | null; endReason?: string | null } | undefined} />
          {statusNote}
        </p>
      )}
      {summary.data?.doubtful && (
        <div className="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm no-print">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0">
            <p className="font-medium text-destructive">Marked as doubtful</p>
            <p className="whitespace-pre-wrap break-words">{summary.data.doubtful.remark}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {summary.data.doubtful.by ? `${summary.data.doubtful.by} · ` : ""}
              {new Date(summary.data.doubtful.at).toLocaleString()}
            </p>
          </div>
        </div>
      )}
      {/* Top bar: back, the everyday tools, and the rest behind "More" */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Results
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <AskAiButton
            label="Ask AI"
            prompt={`Summarize session ${sessionId} — scores, candidate strengths, gaps, and any errors.`}
            extraContext={{ sessionId }}
          />
          {summary.data?.candidateId && (
            <Button
              variant={cvOpen ? "secondary" : "outline"}
              onClick={onToggleCv}
              aria-pressed={cvOpen}
              title={cvOpen ? "Hide the candidate's CV" : "Show the candidate's CV beside the report"}
            >
              <FileText className="mr-2 h-4 w-4" />
              {cvOpen ? "Hide CV" : "Show CV"}
            </Button>
          )}
          {hasReport && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={exporting}>
                  {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" /> : <FileDown className="mr-2 h-4 w-4" />}
                  {exporting ? `${exportProgress || "Exporting..."} ${exportPercent}%` : "Export"}
                  {!exporting && <ChevronDown className="ml-1.5 h-4 w-4" aria-hidden />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setPdfBuilderOpen(true)}>
                  <Settings2 className="mr-2 h-4 w-4" />
                  Customize PDF
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleExportPDF()}>
                  <FileDown className="mr-2 h-4 w-4" />
                  Quick export of this page
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="More actions">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setErrorLogOpen(true)}>Error log</DropdownMenuItem>
              {canDecide && (
                <DropdownMenuItem onSelect={() => setDoubtfulOpen(true)}>
                  {summary.data?.doubtful ? "Edit doubtful mark" : "Mark as doubtful"}
                </DropdownMenuItem>
              )}
              {canRetranscribe && !captureFailure && (
                <DropdownMenuItem disabled={retranscribing} onSelect={() => setShowRetranscribeConfirm(true)}>
                  {retranscribing ? "Re-transcribing..." : "Re-transcribe from recording"}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {roundTabs}

      {summary.isLoading ? (
        <Skeleton className="h-96" />
      ) : summary.isError && !summary.data ? (
        <Card className="border-destructive/40" role="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <p className="text-sm text-destructive">This report didn&apos;t load: {summary.error.message}</p>
            <Button size="sm" variant="outline" onClick={() => void summary.refetch()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className={cn("grid gap-6", !cvOpen ? "xl:grid-cols-[minmax(0,1fr)_16rem]" : "lg:grid-cols-[minmax(0,1fr)_13rem]")}>
          {/* Report area — this div is captured for PDF */}
          <div
            ref={reportRef}
            className={cn(
              "min-w-0 space-y-6 bg-background",
              pdfCapture && "pdf-capture",
            )}
          >
            <ReportHero data={report} />


            {captureFailure && (
              <Card className="border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 no-print">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <p className="text-sm">
                    Candidate answers weren&apos;t captured, so this interview was not scored.
                    {canRetranscribe
                      ? " Re-transcribe from recording."
                      : " There is no recording to rebuild them from."}
                  </p>
                  {canRetranscribe && (
                    <Button size="sm" onClick={handleRetranscribe} disabled={retranscribing}>
                      {retranscribing ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />
                      ) : (
                        <Mic className="mr-2 h-4 w-4" />
                      )}
                      {retranscribing ? "Re-transcribing..." : "Re-transcribe from recording"}
                    </Button>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Generate report if no summary yet */}
            {!summary.data?.summary && !captureFailure && (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center justify-center py-12">
                  {generating || reportPending ? (
                    <>
                      <Loader2 className="mb-3 h-8 w-8 animate-spin text-primary" />
                      <p className="mb-1 font-medium">Generating report…</p>
                      <p className="text-sm text-muted-foreground">
                        Analyzing the interview. This usually takes under a minute.
                      </p>
                    </>
                  ) : (
                    <>
                      <Sparkles className="mb-3 h-8 w-8 text-muted-foreground" />
                      <p className="mb-1 font-medium">
                        {reportFailed ? "The report didn't finish" : "No report generated yet"}
                      </p>
                      <p className="mb-4 text-sm text-muted-foreground">
                        {reportFailed
                          ? "Automatic generation failed. Try again."
                          : "Generate an analysis of this interview session."}
                      </p>
                      <Button
                        onClick={handleRequestReport}
                        disabled={!summary.data?.messages.length}
                      >
                        <Sparkles className="mr-2 h-4 w-4" />
                        Generate Report
                      </Button>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {!pdfCapture && (
              <AiRunHistory
                subjectType="session"
                subjectId={sessionId}
                flows={["round1-summary"]}
                limit={1}
                live={generating || reportPending}
                className="no-print"
              />
            )}

            <ReportSummary data={report} />
            <ReportStrengths data={report} />
            <ReportSkills data={report} />
            <ReportCoding data={report} />

            <ReportQuestions data={report} />

            {/* Research Findings */}
            {researchFindings.length > 0 && (
              <RCard>
                <RCardHeader>
                  <RCardTitle className="flex items-center gap-2">
                    Research Findings
                  </RCardTitle>
                </RCardHeader>
                <RCardContent className="space-y-6">
                  {researchFindings.map((rf, i) => (
                    <div key={i} className="space-y-3 rounded-lg border p-4">
                      <p className="text-sm font-medium">{rf.question}</p>
                      <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                        {rf.summary}
                      </p>
                      {rf.keyTopics && rf.keyTopics.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-xs font-medium text-secondary-600 dark:text-secondary-400">
                            Key Topics
                          </p>
                          {rf.keyTopics.map((kt, j) => (
                            <div key={j} className="rounded-md bg-muted/50 p-3">
                              <p className="text-xs font-semibold">
                                {kt.topic}
                              </p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {kt.details}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                      {rf.dataPoints && rf.dataPoints.length > 0 && (
                        <div>
                          <p className="mb-1 text-xs font-medium text-tertiary-600 dark:text-tertiary-300">
                            Key Data Points
                          </p>
                          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                            {rf.dataPoints.map((dp, j) => (
                              <li key={j}>{String(dp)}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ))}
                </RCardContent>
              </RCard>
            )}

            {/* Tone & Communication */}
            {toneAnalysis &&
              (toneAnalysis.details ||
                (toneAnalysis.segments &&
                  toneAnalysis.segments.length > 0)) && (
                <RCard>
                  <RCardHeader>
                    <RCardTitle className="flex items-center gap-2">
                      Tone &amp; Communication
                      {toneAnalysis.overall && (
                        <Badge variant="outline" className="ml-auto capitalize">
                          {toneAnalysis.overall}
                        </Badge>
                      )}
                    </RCardTitle>
                  </RCardHeader>
                  <RCardContent className="space-y-4">
                    {toneAnalysis.details && (
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        {toneAnalysis.details}
                      </p>
                    )}
                    {toneAnalysis.segments &&
                      toneAnalysis.segments.length > 0 && (
                        <div className="space-y-3">
                          {toneAnalysis.segments.map((seg, i) => (
                            <div
                              key={i}
                              className="rounded-lg border p-3 space-y-1"
                            >
                              <div className="flex items-center justify-between">
                                <p className="text-sm font-medium truncate max-w-[70%]">
                                  {seg.question}
                                </p>
                                <div className="flex gap-2">
                                  <Badge
                                    variant="outline"
                                    className="capitalize text-xs"
                                  >
                                    {seg.tone}
                                  </Badge>
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-xs capitalize",
                                      seg.confidence === "high" &&
                                        "border-green-300 text-green-700 dark:border-green-700 dark:text-green-400",
                                      seg.confidence === "low" &&
                                        "border-red-300 text-red-700 dark:border-red-700 dark:text-red-400",
                                    )}
                                  >
                                    {seg.confidence}
                                  </Badge>
                                </div>
                              </div>
                              {seg.notes && (
                                <p className="text-xs text-muted-foreground">
                                  {seg.notes}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                  </RCardContent>
                </RCard>
              )}

            {/* Key Insights + Themes + Sentiment */}
            {(keyInsights.length > 0 ||
              (summary.data?.themes && summary.data.themes.length > 0) ||
              sentimentData) && (
              <div className="grid gap-6 md:grid-cols-3">
                {keyInsights.length > 0 && (
                  <RCard
                    className={
                      !sentimentData &&
                      (!summary.data?.themes ||
                        summary.data.themes.length === 0)
                        ? "md:col-span-3"
                        : ""
                    }
                  >
                    <RCardHeader>
                      <RCardTitle className="flex items-center gap-2">
                        Key Insights
                      </RCardTitle>
                    </RCardHeader>
                    <RCardContent>
                      <ul className="list-disc space-y-1.5 pl-4 text-sm">
                        {keyInsights.map((insight, i) => (
                          <li key={i}>{String(insight)}</li>
                        ))}
                      </ul>
                    </RCardContent>
                  </RCard>
                )}

                {summary.data?.themes && summary.data.themes.length > 0 && (
                  <RCard>
                    <RCardHeader>
                      <RCardTitle className="flex items-center gap-2">
                        Themes
                      </RCardTitle>
                    </RCardHeader>
                    <RCardContent>
                      <div className="flex flex-wrap gap-2">
                        {summary.data.themes.map((theme: string) => (
                          <Badge key={theme} variant="outline">
                            {theme}
                          </Badge>
                        ))}
                      </div>
                    </RCardContent>
                  </RCard>
                )}

                {sentimentData && (
                  <RCard>
                    <RCardHeader>
                      <RCardTitle className="flex items-center justify-between">
                        <span className="flex items-center gap-2">
                          <SmilePlus className="h-4 w-4" />
                          Sentiment
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "capitalize",
                            sentimentData.overall === "positive"
                              ? "border-secondary-200 bg-secondary-50 text-secondary-700 dark:border-secondary-800 dark:bg-secondary-900/30 dark:text-secondary-300"
                              : sentimentData.overall === "negative"
                                ? "border-destructive-200 bg-destructive-50 text-destructive-700 dark:border-destructive-800 dark:bg-destructive-900/30 dark:text-destructive-300"
                                : "border-tertiary-200 bg-tertiary-50 text-tertiary-700 dark:border-tertiary-800 dark:bg-tertiary-900/30 dark:text-tertiary-300",
                          )}
                        >
                          {sentimentData.overall ?? "N/A"}
                        </Badge>
                      </RCardTitle>
                    </RCardHeader>
                    {sentimentData.details && (
                      <RCardContent>
                        <p className="text-sm text-muted-foreground">
                          {sentimentData.details}
                        </p>
                      </RCardContent>
                    )}
                  </RCard>
                )}
              </div>
            )}

            {/* Whiteboard — shown if any whiteboard messages exist */}
            {(() => {
              const whiteboardMsgs = summary.data?.messages.filter(
                (m: any) =>
                  m.contentType === "WHITEBOARD" && m.whiteboardImageUrl,
              );
              if (!whiteboardMsgs || whiteboardMsgs.length === 0) return null;
              return (
                <RCard>
                  <RCardHeader>
                    <RCardTitle className="flex items-center gap-2">
                      Whiteboard
                      <Badge variant="secondary" className="ml-1 font-normal">
                        {whiteboardMsgs.length}{" "}
                        {whiteboardMsgs.length === 1 ? "drawing" : "drawings"}
                      </Badge>
                    </RCardTitle>
                  </RCardHeader>
                  <RCardContent>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {whiteboardMsgs.map((msg: any) => {
                        const label = (
                          msg.whiteboardData as Record<string, unknown> | null
                        )?.label as string | undefined;
                        const alt = label ?? "Whiteboard drawing";
                        return (
                          <button
                            key={msg.id}
                            type="button"
                            className="group overflow-hidden rounded-lg border bg-card p-1.5 text-left transition-shadow hover:shadow-md hover:ring-1 hover:ring-primary/30"
                            onClick={() =>
                              setLightboxImg({
                                src: msg.whiteboardImageUrl!,
                                alt,
                              })
                            }
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={msg.whiteboardImageUrl!}
                              alt={alt}
                              className="h-44 w-full rounded object-contain"
                            />
                            <div className="mt-1 flex items-center justify-between px-0.5">
                              {label && (
                                <p className="truncate text-[11px] font-medium text-muted-foreground">
                                  {label}
                                </p>
                              )}
                              <p className="ml-auto text-[10px] text-muted-foreground/60">
                                {new Date(msg.timestamp).toLocaleTimeString(
                                  undefined,
                                  {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  },
                                )}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </RCardContent>
                </RCard>
              );
            })()}

            <ReportIntegrity data={report} sessionId={sessionId} />
            <IntegrityAssessmentCard
              assessment={summary.data?.integrity}
              signals={summary.data?.integritySignals}
            />
            {strikeEvents.length > 0 && (
              <RCard>
                <RCardHeader className="pb-3">
                  <RCardTitle className="flex items-center gap-2 text-base">
                    Strike evidence
                  </RCardTitle>
                </RCardHeader>
                <RCardContent>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {strikeEvents.map((v, i) => {
                      const label = STRIKE_LABEL[v.type] ?? v.type;
                      const reason = v.evidence?.whatDetected || v.detail || label;
                      const ev = v.evidence;
                      return (
                        <div key={`${v.timestamp}-${i}`} className="overflow-hidden rounded-md border">
                          <div className="grid grid-cols-2 gap-px bg-border">
                            <div className="bg-background">
                              {v.imageUrl ? (
                                <button
                                  type="button"
                                  className="block w-full"
                                  onClick={() =>
                                    setLightboxImg({ src: v.imageUrl!, alt: `Webcam · ${reason}` })
                                  }
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={v.imageUrl}
                                    alt={`Strike ${i + 1} webcam: ${reason}`}
                                    className="aspect-video w-full object-contain bg-muted"
                                  />
                                </button>
                              ) : (
                                <div className="flex aspect-video items-center justify-center bg-muted px-2 text-center text-xs text-muted-foreground">
                                  No webcam
                                </div>
                              )}
                              <p className="px-2 py-1 text-xs text-muted-foreground">
                                Webcam
                              </p>
                            </div>
                            <div className="bg-background">
                              {v.screenImageUrl ? (
                                <button
                                  type="button"
                                  className="block w-full"
                                  onClick={() =>
                                    setLightboxImg({
                                      src: v.screenImageUrl!,
                                      alt: `Screen · ${reason}`,
                                    })
                                  }
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={v.screenImageUrl}
                                    alt={`Strike ${i + 1} screen: ${reason}`}
                                    className="aspect-video w-full object-contain bg-muted"
                                  />
                                </button>
                              ) : (
                                <div className="flex aspect-video items-center justify-center bg-muted px-2 text-center text-xs text-muted-foreground">
                                  {(summary.data?.preflightDevice as { proctoringMode?: string } | null)?.proctoringMode === "MOBILE_BROWSER_PROCTOR"
                                    ? "Mobile Browser Mode (Tab/Focus Proctoring Active)"
                                    : "No screen share"}
                                </div>
                              )}
                              <p className="px-2 py-1 text-xs text-muted-foreground">
                                Shared screen
                              </p>
                            </div>
                          </div>
                          <div className="space-y-2 px-3 py-2 text-xs">
                            <p className="font-medium text-foreground">
                              Strike {ev?.strikeNumber ?? i + 1}: {label}
                            </p>
                            <dl className="grid gap-1 text-muted-foreground sm:grid-cols-[7rem_1fr]">
                              <dt className="font-medium text-foreground/80">When</dt>
                              <dd>{ev?.when ?? new Date(v.timestamp).toLocaleString()}</dd>
                              <dt className="font-medium text-foreground/80">What detected</dt>
                              <dd>{reason}</dd>
                              <dt className="font-medium text-foreground/80">Displays</dt>
                              <dd>
                                {ev?.displaysSummary ??
                                  (v.displayInfo
                                    ? `${v.displayInfo.count} display(s)`
                                    : "Unknown")}
                              </dd>
                              <dt className="font-medium text-foreground/80">Evidence</dt>
                              <dd>{ev?.evidenceAttached ?? "—"}</dd>
                            </dl>
                            {v.narrative && (
                              <p className="border-t pt-2 text-muted-foreground leading-relaxed">
                                {v.narrative}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </RCardContent>
              </RCard>
            )}

            {/* Code Snippets */}
            {(() => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const codeMsgs = summary.data?.messages.filter(
                (m: any) => (m.contentType as string) === "CODE",
              );
              if (!codeMsgs || codeMsgs.length === 0) return null;

              // Match by stable snippet id first, then label. Never by array index —
              // summary generation drops empty snippets, so index alignment can attach
              // an evaluation to the wrong code message.
              const usedEval = new Set<number>();
              const matchEval = (
                snippetId: string | undefined,
                label: string,
              ): CodeEvaluation | undefined => {
                if (snippetId) {
                  const byId = codeEvaluations.findIndex(
                    (e, i) =>
                      !usedEval.has(i) &&
                      e.snippetId &&
                      e.snippetId.trim() === snippetId.trim(),
                  );
                  if (byId >= 0) {
                    usedEval.add(byId);
                    return codeEvaluations[byId];
                  }
                }
                const byLabel = codeEvaluations.findIndex(
                  (e, i) =>
                    !usedEval.has(i) &&
                    e.snippetLabel &&
                    e.snippetLabel.trim().toLowerCase() === label.trim().toLowerCase(),
                );
                if (byLabel >= 0) {
                  usedEval.add(byLabel);
                  return codeEvaluations[byLabel];
                }
                return undefined;
              };

              return (
                <RCard id="snippets">
                  <RCardHeader>
                    <RCardTitle className="flex items-center gap-2">
                      Code Snippets
                      <Badge variant="secondary" className="ml-1 font-normal">
                        {codeMsgs.length}{" "}
                        {codeMsgs.length === 1 ? "snippet" : "snippets"}
                      </Badge>
                    </RCardTitle>
                    {codeEvaluations.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        Regenerate the report to attach question, expected approach, and level-calibrated review for each snippet.
                      </p>
                    )}
                  </RCardHeader>
                  <RCardContent className="space-y-6">
                    {codeMsgs.map((msg: any) => {
                      const data = msg.whiteboardData as Record<
                        string,
                        unknown
                      > | null;
                      const label = (data?.label as string) ?? "Code Snippet";
                      const code = (data?.code as string) ?? "";
                      const language =
                        (data?.language as string) ?? "plaintext";
                      const snippetId =
                        typeof msg.content === "string" && msg.content.trim()
                          ? msg.content.trim()
                          : undefined;
                      const ev = matchEval(snippetId, label);
                      return (
                        <div
                          key={msg.id}
                          className="overflow-hidden rounded-lg border"
                        >
                          <div className="space-y-3 border-b bg-muted/30 px-4 py-3 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">{label}</span>
                              {typeof ev?.score === "number" && (
                                <Badge variant="secondary">Score {ev.score}/10</Badge>
                              )}
                              {ev?.levelNotes && (
                                <span className="text-xs text-muted-foreground">{ev.levelNotes}</span>
                              )}
                            </div>
                            {ev?.question && (
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">
                                  Question asked
                                </p>
                                <p className="text-sm">{ev.question}</p>
                              </div>
                            )}
                            {ev?.candidateAnswer && (
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">
                                  What they answered
                                </p>
                                <p className="text-sm text-muted-foreground italic">
                                  “{ev.candidateAnswer}”
                                </p>
                              </div>
                            )}
                            {ev?.expectedApproach && (
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">
                                  Expected approach (for their level)
                                </p>
                                <p className="text-sm whitespace-pre-wrap">{ev.expectedApproach}</p>
                              </div>
                            )}
                            {ev?.evaluation && (
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">
                                  AI review
                                </p>
                                <p className="text-sm whitespace-pre-wrap">{ev.evaluation}</p>
                              </div>
                            )}
                            {ev?.whatWentWrong && ev.whatWentWrong.length > 0 && (
                              <div>
                                <p className="mb-1 text-xs font-medium text-muted-foreground">
                                  What went wrong (vs their level)
                                </p>
                                <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
                                  {ev.whatWentWrong.map((w, j) => (
                                    <li key={j}>{w}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>

                          <div className="bg-zinc-950">
                            <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900 px-3 py-1.5">
                              <span className="text-xs font-medium text-zinc-200">
                                Their code
                              </span>
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant="outline"
                                  className="border-zinc-700 text-[10px] font-normal text-zinc-400"
                                >
                                  {getCodeLanguage(language)
                                    ? `${getCodeLanguage(language)!.label} ${getCodeLanguage(language)!.version}`
                                    : language}
                                </Badge>
                                <span className="text-[10px] text-zinc-500">
                                  {new Date(msg.timestamp).toLocaleTimeString(
                                    undefined,
                                    {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    },
                                  )}
                                </span>
                              </div>
                            </div>
                            <CodeBlock
                              code={code}
                              language={language}
                              className="text-sm"
                            />
                          </div>

                          {ev?.referenceCode?.trim() && (
                            <div className="border-t bg-zinc-950">
                              <div className="border-b border-zinc-800 bg-zinc-900 px-3 py-1.5">
                                <span className="text-xs font-medium text-zinc-200">
                                  Reference solution (level-appropriate)
                                </span>
                              </div>
                              <CodeBlock
                                code={ev.referenceCode}
                                language={ev.language || language}
                                className="text-sm"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </RCardContent>
                </RCard>
              );
            })()}

            {/* Audio Recording */}
            {summary.data?.audioRecordingUrl && (
              <RCard id="recording">
                <RCardHeader>
                  <RCardTitle className="flex items-center gap-2">
                    Audio Recording
                  </RCardTitle>
                </RCardHeader>
                <RCardContent className="space-y-2">
                  {!audioCanPlay && !audioFailed && (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                      Loading recording…
                    </p>
                  )}
                  {audioFailed && (
                    <p className="text-xs text-destructive">
                      {audioFailReason ?? "Recording file could not be played."}{" "}
                      <a
                        href={summary.data.audioRecordingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        Open in new tab
                      </a>
                    </p>
                  )}
                  <audio
                    controls
                    preload="auto"
                    src={summary.data.audioRecordingUrl}
                    className={cn("w-full", !audioCanPlay && !audioFailed && "opacity-50")}
                    onCanPlay={() => {
                      setAudioCanPlay(true);
                      setAudioFailed(false);
                    }}
                    onError={() => {
                      setAudioFailed(true);
                      const url = summary.data?.audioRecordingUrl;
                      if (url) void recordingFailureReason(url).then(setAudioFailReason);
                    }}
                  />
                </RCardContent>
              </RCard>
            )}
            {!summary.data?.audioRecordingUrl && !summary.data?.mediaClearedAt && summary.data?.status === "COMPLETED" && (
              <RCard>
                <RCardHeader>
                  <RCardTitle className="flex items-center gap-2 text-base">
                    Audio Recording
                  </RCardTitle>
                </RCardHeader>
                <RCardContent>
                  <p className="text-sm text-muted-foreground">
                    No recording was saved for this session. New interviews always capture mic + AI audio when the session ends cleanly.
                  </p>
                </RCardContent>
              </RCard>
            )}

            {/* Screenshots */}
            {(() => {
              const screenshots = summary.data?.screenshots as
                | {
                    url: string;
                    path: string;
                    timestamp: string;
                    type: "camera" | "screen";
                  }[]
                | null;
              if (!screenshots || screenshots.length === 0) return null;
              const cameraShots = screenshots.filter(
                (s) => s.type === "camera",
              );
              const screenShots = screenshots.filter(
                (s) => s.type === "screen",
              );
              return (
                <RCard>
                  <RCardHeader>
                    <RCardTitle className="flex flex-wrap items-center gap-2">
                      Interview Screenshots
                      <Badge variant="secondary" className="ml-1 font-normal">
                        {screenshots.length}{" "}
                        {screenshots.length === 1 ? "capture" : "captures"}
                      </Badge>
                      {(summary.data?.preflightDevice as { proctoringMode?: string } | null)?.proctoringMode === "MOBILE_BROWSER_PROCTOR" && screenShots.length === 0 && (
                        <Badge
                          variant="outline"
                          className="border-blue-500/40 bg-blue-500/10 text-xs font-medium text-blue-700 dark:text-blue-300"
                        >
                          Mobile Browser Mode (Tab/Focus Proctoring Active)
                        </Badge>
                      )}
                    </RCardTitle>
                  </RCardHeader>
                  <RCardContent className="space-y-4">
                    {cameraShots.length > 0 && (
                      <div>
                        <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                          <Camera className="h-3.5 w-3.5" />
                          Camera
                        </p>
                        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
                          {cameraShots.map((shot, i) => (
                            <button
                              key={i}
                              type="button"
                              className="group overflow-hidden rounded-lg border bg-card p-1 text-left transition-shadow hover:shadow-md hover:ring-1 hover:ring-primary/30"
                              onClick={() =>
                                setLightboxImg({
                                  src: shot.url,
                                  alt: `Camera screenshot at ${new Date(shot.timestamp).toLocaleTimeString()}`,
                                })
                              }
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={shot.url}
                                alt={`Camera at ${new Date(shot.timestamp).toLocaleTimeString()}`}
                                className="h-24 w-full rounded object-cover"
                              />
                              <p className="mt-0.5 text-center text-[10px] text-muted-foreground/60">
                                {new Date(shot.timestamp).toLocaleTimeString(
                                  undefined,
                                  {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  },
                                )}
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {screenShots.length > 0 && (
                      <div>
                        <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                          <Monitor className="h-3.5 w-3.5" />
                          Screen
                        </p>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          {screenShots.map((shot, i) => (
                            <button
                              key={i}
                              type="button"
                              className="group overflow-hidden rounded-lg border bg-card p-1 text-left transition-shadow hover:shadow-md hover:ring-1 hover:ring-primary/30"
                              onClick={() =>
                                setLightboxImg({
                                  src: shot.url,
                                  alt: `Screen screenshot at ${new Date(shot.timestamp).toLocaleTimeString()}`,
                                })
                              }
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={shot.url}
                                alt={`Screen at ${new Date(shot.timestamp).toLocaleTimeString()}`}
                                className="h-36 w-full rounded object-cover"
                              />
                              <p className="mt-0.5 text-center text-[10px] text-muted-foreground/60">
                                {new Date(shot.timestamp).toLocaleTimeString(
                                  undefined,
                                  {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  },
                                )}
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </RCardContent>
                </RCard>
              );
            })()}

            {/* Transcript — collapsible (forced open during PDF export) */}
            <RCard id="transcript">
              <RCardHeader>
                <div className="flex items-center justify-between gap-3">
                  <RCardTitle className="min-w-0">
                    <button
                      type="button"
                      aria-expanded={transcriptOpen || pdfCapture}
                      aria-controls="report-transcript-body"
                      onClick={() => setTranscriptOpen((prev) => !prev)}
                      className="-ml-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Transcript
                      <Badge variant="secondary" className="font-normal">
                        {transcriptMessages.length} messages
                      </Badge>
                      {transcriptFromRecording && (
                        <span className="text-xs font-normal text-muted-foreground">Candidate answers rebuilt from recording</span>
                      )}
                      {!pdfCapture &&
                        (transcriptOpen ? (
                          <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
                        ))}
                    </button>
                  </RCardTitle>
                  {!pdfCapture && transcriptMessages.length > 0 && (
                    <Button type="button" variant="outline" size="sm" className="no-print h-8 gap-1.5" onClick={() => void copyTranscript()}>
                      {transcriptCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {transcriptCopied ? "Copied" : "Copy"}
                    </Button>
                  )}
                </div>
              </RCardHeader>
              {(transcriptOpen || pdfCapture) && (
                <RCardContent id="report-transcript-body">
                  <div className={pdfCapture ? "space-y-4" : ""}>
                    {transcriptMessages.length === 0 ? (
                      <p className="py-8 text-center text-muted-foreground">
                        No messages recorded for this session.
                      </p>
                    ) : (
                      <div
                        className={
                          pdfCapture
                            ? "space-y-4"
                            : "max-h-[min(70vh,900px)] space-y-4 overflow-y-auto pr-2 code-scrollbar"
                        }
                      >
                        {transcriptMessages.map((msg) => {
                          const isUser = msg.role === "USER";
                          const isChat = msg.transcription === "chat";
                          return (
                            <div
                              key={msg.id}
                              className={`flex gap-3 ${isUser ? "flex-row-reverse" : ""}`}
                            >
                              <div
                                className={`max-w-[85%] rounded-lg px-4 py-2.5 ${
                                  isUser
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-secondary-100 dark:bg-secondary text-secondary-900 dark:text-secondary-foreground"
                                }`}
                              >
                                <div className="mb-1 flex items-center justify-between gap-3">
                                  <span
                                    className={`flex items-center gap-1 text-xs font-semibold ${isUser ? "text-primary-foreground/80" : "text-secondary-700 dark:text-secondary-300"}`}
                                  >
                                    {isUser ? (
                                      isChat ? (
                                        <MessageSquare className="h-3 w-3" />
                                      ) : (
                                        <Mic className="h-3 w-3" />
                                      )
                                    ) : (
                                      <Volume2 className="h-3 w-3" />
                                    )}
                                    {isUser ? "Participant" : "Interviewer"}
                                  </span>
                                  <span
                                    className={`shrink-0 text-[10px] ${isUser ? "text-primary-foreground/60" : "text-secondary-600 dark:text-secondary-400"}`}
                                  >
                                    {formatMsgTime(msg.timestamp)}
                                  </span>
                                </div>
                                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                                  {msg.content}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </RCardContent>
              )}
            </RCard>
          </div>

          <SessionRail
            className={cn("order-first", !cvOpen ? "xl:sticky xl:top-4 xl:order-none xl:self-start" : "lg:sticky lg:top-4 lg:order-none lg:self-start")}
            jump={jump}
            decision={
              <>{canDecide && (
                <MediaReviewActions
                  sessionId={sessionId}
                  candidateId={summary.data?.candidateId}
                  status={(summary.data as { mediaReviewStatus?: string } | undefined)?.mediaReviewStatus}
                  expiresAt={(summary.data as { mediaExpiresAt?: string | null } | undefined)?.mediaExpiresAt}
                  clearedAt={(summary.data as { mediaClearedAt?: string | null } | undefined)?.mediaClearedAt}
                  rejectReason={(summary.data as { rejectReason?: string | null } | undefined)?.rejectReason}
                  rejectTags={(summary.data as { rejectTags?: string[] | null } | undefined)?.rejectTags}
                  candidateName={summary.data?.participantName}
                />
              )}
              {isOrgAdminRole(currentOrg?.role) && summary.data?.status === "DISQUALIFIED" && !(summary.data as { supersededAt?: string | null }).supersededAt && (
                <RescheduleDisqualifiedButton sessionId={sessionId} candidateName={summary.data?.participantName} onDone={() => void summary.refetch()} />
              )}
              </>
            }
          />
        </div>
      )}

      <SessionErrorLogButton sessionId={sessionId} open={errorLogOpen} onOpenChange={setErrorLogOpen} hideTrigger />
      <DoubtfulMark sessionId={sessionId} doubtful={summary.data?.doubtful} open={doubtfulOpen} onOpenChange={setDoubtfulOpen} />

      <PdfBuilderDialog
        open={pdfBuilderOpen}
        onOpenChange={setPdfBuilderOpen}
        data={report}
        organizationId={(summary.data as { organizationId?: string } | undefined)?.organizationId ?? currentOrg?.id}
        sessionId={sessionId}
      />

      {/* End interview confirmation for in-progress sessions */}
      <AlertDialog open={showEndConfirm} onOpenChange={setShowEndConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              End interview and generate report?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This interview is still in progress. Generating the report will
              end the interview — the candidate will no longer be able to
              continue. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmEndAndGenerate}>
              End Interview & Generate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showRetranscribeConfirm} onOpenChange={setShowRetranscribeConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Re-transcribe from recording?</AlertDialogTitle>
            <AlertDialogDescription>
              The candidate&apos;s spoken answers will be rebuilt from the recording and the
              report will be generated again. Interviewer lines and typed answers stay as they
              are. This can take a few minutes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRetranscribe}>Re-transcribe</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Lightbox overlay for whiteboard drawings */}
      {lightboxImg && (
        <div
          className="!m-0 fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
          onClick={() => setLightboxImg(null)}
        >
          <button
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
            onClick={() => setLightboxImg(null)}
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxImg.src}
            alt={lightboxImg.alt}
            className="max-h-[90vh] max-w-[90vw] rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

/** Why a recording URL won't play, from a HEAD request to it (status only, no body). */
async function recordingFailureReason(url: string): Promise<string> {
  try {
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (res.status === 403) return "The playback link expired. Reload the page to get a new one.";
    if (res.status === 404) {
      return "The recording file is not in storage. The end-of-interview save may not have finished; it can be rebuilt from the uploaded parts.";
    }
    if (res.status >= 500) return `Storage could not be reached (${res.status}). Try again in a minute.`;
    if (res.ok && res.headers.get("content-length") === "0") return "The recording file is empty.";
    if (res.ok) return "The file is there but this browser could not decode it. Download it or open it in a new tab.";
    return `The recording could not be loaded (${res.status}).`;
  } catch {
    return "The recording could not be loaded (network error).";
  }
}
