"use client";

import { formatInstantDdMm } from "@/lib/date-time-picker";
import { CopyField } from "@/components/round-two/create-round-two-sheet";
import { PlanChat } from "@/components/round-two/plan-chat";
import { PlanEditor } from "@/components/round-two/plan-editor";
import { AiRunHistory } from "@/components/ai/reasoning-timeline";
import { RoundTwoReportView } from "@/components/round-two/report-view";
import { PdfBuilderDialog } from "@/components/report/pdf-builder-dialog";
import { roundTwoToReportData } from "@/lib/round-two/pdf-report";
import { PanelVsAi, RoundTwoScorecard } from "@/components/round-two/scorecard-panel";
import { RescheduleRoundTwoButton } from "@/components/round-two/reschedule-dialog";
import { ResendLinksButton } from "@/components/round-two/resend-links-dialog";
import { SessionDeviceCard } from "@/components/session/session-device-card";
import type { DeviceInfo } from "@/lib/device-info";
import { RoundTwoMedia } from "@/components/round-two/round-media";
import { TaskAnswers } from "@/components/round-two/room/task-history";
import { RoundTwoStatusBadge } from "@/components/round-two/status-badge";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type { QuestionPlanItem, RoundTwoReport } from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { deliveryToast } from "@/components/messaging/delivery-toast";
import { joinPhone, PanelAddRow, PhoneField } from "@/components/round-two/panel-add-row";
import { ArrowLeft, Download, Link2, Loader2, RefreshCw, Send, Sparkles, Star, Video, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

function fmt(d: string | null | undefined) {
  return formatInstantDdMm(d) || "Not set";
}

/** Every Round 2 attempt for this candidate; the earlier ones stay as history. */
function RoundAttempts({ candidateId, currentId }: { candidateId: string; currentId: string }) {
  const q = trpc.roundTwo.roundsForCandidate.useQuery({ candidateId }, { retry: false });
  const rows = q.data ?? [];
  if (rows.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Attempts</span>
      {[...rows].reverse().map((a, i) => (
        <Link
          key={a.id}
          href={`/round-two/${a.id}`}
          className={
            a.id === currentId
              ? "rounded-full border border-primary bg-primary/10 px-2.5 py-0.5 font-medium text-primary"
              : "rounded-full border px-2.5 py-0.5 text-muted-foreground hover:bg-muted"
          }
        >
          #{i + 1} · {a.status.replace("_", "-")}
        </Link>
      ))}
    </div>
  );
}

export default function RoundTwoDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const q = trpc.roundTwo.get.useQuery(
    { id },
    { refetchInterval: (d) => (d?.round.reportStatus === "pending" || d?.round.reportStatus === "generating" || d?.round.status === "live" ? 8000 : false) },
  );
  const live = trpc.roundTwo.live.useQuery(
    { id },
    {
      enabled: q.data?.round.status === "ended" || q.data?.round.status === "live",
      refetchOnWindowFocus: false,
      refetchInterval: q.data?.round.status === "live" ? 30_000 : false,
    },
  );
  const tasks = trpc.roundTwo.tasks.useQuery({ id }, { enabled: q.data?.round.status === "ended" });
  const [plan, setPlan] = useState<QuestionPlanItem[]>([]);
  const [planDirty, setPlanDirty] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [sendTo, setSendTo] = useState<{ id: string; code: string; number: string } | null>(null);
  const [newLink, setNewLink] = useState<string | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [inviteLinks, setInviteLinks] = useState<{ email: string; link: string }[]>([]);
  const [confirm, setConfirm] = useState<"end" | "cancel" | null>(null);

  useEffect(() => {
    if (q.data && !planDirty) setPlan(q.data.round.questionPlan);
  }, [q.data, planDirty]);

  const onErr = (err: { message: string }) => toast({ title: "Failed", description: err.message, variant: "destructive" });
  const refresh = () => void utils.roundTwo.get.invalidate({ id });
  const savePlan = trpc.roundTwo.updatePlan.useMutation({
    onSuccess: () => {
      setPlanDirty(false);
      refresh();
      toast({ title: "Plan saved" });
    },
    onError: onErr,
  });
  const invite = trpc.roundTwo.invite.useMutation({
    onSuccess: (r) => {
      r.invites.forEach((i) => toast(deliveryToast({ email: i.delivery, whatsapp: i.whatsapp })));
      setInviteLinks((l) => [...l.filter((x) => !r.invites.some((i) => i.email === x.email)), ...r.invites.map((i) => ({ email: i.email, link: i.link }))]);
      refresh();
    },
    onError: onErr,
  });
  const sendLink = trpc.roundTwo.resendPanelInvite.useMutation({
    onSuccess: (i) => {
      setSendTo(null);
      toast(deliveryToast({ email: i.delivery, whatsapp: i.whatsapp }));
      setInviteLinks((l) => [...l.filter((x) => x.email !== i.email), { email: i.email, link: i.link }]);
      refresh();
    },
    onError: onErr,
  });
  const revoke = trpc.roundTwo.revokeParticipant.useMutation({ onSuccess: refresh, onError: onErr });
  const shareLinks = trpc.roundTwo.ensureShareLinks.useMutation({ onError: onErr });
  const rotate = trpc.roundTwo.rotateCandidateLink.useMutation({
    onSuccess: (r) => {
      setNewLink(r.candidateLink);
      shareLinks.mutate({ id });
    },
    onError: onErr,
  });
  const end = trpc.roundTwo.end.useMutation({ onSuccess: refresh, onError: onErr });
  const cancel = trpc.roundTwo.cancel.useMutation({ onSuccess: refresh, onError: onErr });
  const retry = trpc.roundTwo.retryReport.useMutation({ onSuccess: refresh, onError: onErr });

  if (q.isLoading) return <Skeleton className="mx-auto h-96 max-w-5xl" />;
  if (!q.data) {
    return <p className="mx-auto max-w-5xl text-sm text-muted-foreground">{q.error?.message ?? "Not found"}</p>;
  }
  const { round, candidate, participants, canManage, myRole, myScorecard } = q.data;
  const scoring = (round.status === "live" || round.status === "ended") && myRole !== "observer";
  const panelCards = q.data.scorecards.map((c) => ({
    name: (c.userName as string) || "Interviewer",
    scores: c.scores,
    criterionNotes: (c as { criterionNotes?: unknown }).criterionNotes,
  }));
  const open = ["draft", "scheduled", "live"].includes(round.status);
  const joinable = round.status === "scheduled" || round.status === "live";
  const report = round.report as RoundTwoReport | null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link href="/round-two" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Round 2
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold">{candidate?.name ?? "Candidate"}</h1>
            <RoundTwoStatusBadge status={round.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            {round.title} · {fmt(round.scheduledAt)} · {round.durationMin} min
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {joinable && (
            <Button asChild disabled={!q.data.liveKitConfigured}>
              <Link href={`/r2/${round.id}/room`}>
                <Video className="mr-1.5 h-4 w-4" />
                {round.status === "live" ? "Rejoin room" : "Start / join room"}
              </Link>
            </Button>
          )}
          {canManage && round.status === "live" && (
            <Button variant="destructive" onClick={() => setConfirm("end")}>
              End interview
            </Button>
          )}
          <RescheduleRoundTwoButton
            roundId={round.id}
            status={round.status}
            canManage={canManage}
            variant={round.status === "ended" || round.status === "cancelled" || round.status === "no_show" ? "default" : "outline"}
          />
          {canManage && open && round.status !== "live" && (
            <Button variant="outline" onClick={() => setConfirm("cancel")}>
              Cancel
            </Button>
          )}
        </div>
      </div>

      {round.status === "ended" && round.endReason === "auto_empty" && (
        <p className="rounded-lg border border-amber-600/40 bg-amber-600/5 p-3 text-sm">
          This round was closed automatically because the interview panel left the room. The recording, transcript and report are being prepared from what was captured.
        </p>
      )}
      {round.rescheduledFromId && (
        <p className="text-sm text-muted-foreground">
          Rescheduled from an earlier attempt.{" "}
          <Link href={`/round-two/${round.rescheduledFromId}`} className="underline">
            View it
          </Link>
          {round.rescheduleNote ? ` · Note: ${round.rescheduleNote}` : ""}
        </p>
      )}
      {candidate?.id && <RoundAttempts candidateId={candidate.id} currentId={round.id} />}
      {(round as { candidateDevice?: DeviceInfo | null }).candidateDevice && (
        <SessionDeviceCard
          device={(round as { candidateDevice?: DeviceInfo | null }).candidateDevice}
          compact
        />
      )}

      {!q.data.liveKitConfigured && joinable && (
        <p className="rounded-lg border border-amber-600/40 bg-amber-600/5 p-3 text-sm">
          Live video isn&apos;t configured on this server yet (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET).
        </p>
      )}

      {round.status === "ended" && (
        <div className="space-y-3">
          {round.reportStatus === "ready" && report ? (
            <>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setPdfOpen(true)}>
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export PDF
                </Button>
                {canManage && (
                  <Button size="sm" variant="outline" onClick={() => retry.mutate({ id })} disabled={retry.isLoading}>
                    <RefreshCw className={retry.isLoading ? "mr-1.5 h-3.5 w-3.5 animate-spin" : "mr-1.5 h-3.5 w-3.5"} />
                    Re-analyse
                  </Button>
                )}
              </div>
              <PdfBuilderDialog
                open={pdfOpen}
                onOpenChange={setPdfOpen}
                data={roundTwoToReportData({
                  round,
                  candidate,
                  report,
                  transcript: live.data?.transcript ?? [],
                })}
                organizationId={round.organizationId}
                sessionId={round.sourceSessionId ?? null}
              />
              <RoundTwoReportView
                report={report}
                roundTwoId={id}
                canEditMarks={myRole !== "observer"}
                myScores={(myScorecard?.scores as Record<string, number> | undefined) ?? undefined}
                myName={(myScorecard?.userName as string | undefined) || "You"}
                mySubmitted={!!myScorecard?.submittedAt}
              />
            </>
          ) : round.reportStatus === "failed" ? (
            <Card>
              <CardContent className="flex items-center justify-between gap-4 p-5 text-sm">
                <span>
                  Report generation failed{round.reportError ? `: ${round.reportError}` : "."}
                </span>
                {canManage && (
                  <Button size="sm" variant="outline" onClick={() => retry.mutate({ id })} disabled={retry.isLoading}>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Re-analyse
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> {round.reportStatus === "generating" ? "Transcribing the recording, then writing the report" : "The report is queued"}. You&apos;ll get an email when it&apos;s ready.
              </CardContent>
            </Card>
          )}
          {(tasks.data?.length ?? 0) > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Candidate answers (coding / drawing tasks)</CardTitle>
              </CardHeader>
              <CardContent>
                <TaskAnswers items={tasks.data ?? []} />
              </CardContent>
            </Card>
          )}
          {round.candidateFeedbackAt && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Candidate&apos;s feedback on the interview</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <div className="flex items-center gap-0.5" aria-label={`${round.candidateRating} of 5 stars`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star key={n} className={n <= (round.candidateRating ?? 0) ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4 text-muted-foreground"} />
                  ))}
                </div>
                {round.candidateFeedback ? <p className="whitespace-pre-wrap">{round.candidateFeedback}</p> : <p className="text-muted-foreground">No comment.</p>}
              </CardContent>
            </Card>
          )}
          <AiRunHistory
            subjectType="round_two"
            subjectId={id}
            flows={["round2-report"]}
            limit={1}
            live={round.reportStatus === "pending" || round.reportStatus === "generating"}
          />
        </div>
      )}

      {scoring && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{myScorecard?.submittedAt ? "Your scorecard" : "Score the candidate"}</CardTitle>
            <p className="text-xs text-muted-foreground">
              Your marks per criterion beside the AI&apos;s live analysis. Drafts save automatically; submit to include them in the report.
            </p>
          </CardHeader>
          <CardContent>
            <RoundTwoScorecard
              roundTwoId={id}
              initial={myScorecard as Record<string, unknown> | null}
              aiScores={live.data?.liveScores ?? null}
              layout="wide"
              canRefreshAi={round.status === "live" && !!live.data?.liveScoringEnabled}
            />
          </CardContent>
        </Card>
      )}

      {panelCards.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Panel marks vs AI analysis</CardTitle>
            <p className="text-xs text-muted-foreground">Submitted scorecards (1-5) beside the last live AI suggestion for each criterion.</p>
          </CardHeader>
          <CardContent>
            <PanelVsAi cards={panelCards} ai={live.data?.liveScores ?? null} />
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">Question plan</CardTitle>
            {canManage && open && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setShowChat((v) => !v)}>
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" /> {showChat ? "Hide AI" : "Edit with AI"}
                </Button>
                {planDirty && (
                  <Button size="sm" onClick={() => savePlan.mutate({ id, plan: plan.filter((p) => p.text.trim()) })} disabled={savePlan.isLoading}>
                    Save
                  </Button>
                )}
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {showChat && (
              <div className="h-[380px] rounded-lg border p-3">
                <PlanChat
                  roundTwoId={id}
                  durationMin={round.durationMin}
                  onPlan={(p) => {
                    setPlan(p);
                    setPlanDirty(false);
                    refresh();
                  }}
                />
              </div>
            )}
            <PlanEditor
              plan={plan}
              readOnly={!canManage || !open}
              onChange={(p) => {
                setPlan(p);
                setPlanDirty(true);
              }}
            />
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Panel</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {participants.map((p) => {
                const manage = canManage && p.role !== "host" && open && p.status !== "revoked";
                const sendNow = () => {
                  if (!sendTo || sendLink.isLoading) return;
                  const phone = joinPhone(sendTo.code, sendTo.number);
                  if (phone === null) return toast({ title: "Check the mobile number", variant: "destructive" });
                  sendLink.mutate({ id, participantId: sendTo.id, phone: phone || undefined });
                };
                return (
                  <div key={p.id} className="space-y-2">
                    <div className="flex items-center gap-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{p.name || p.email}</div>
                        <div className="text-xs text-muted-foreground">
                          {p.role} · {p.status}
                        </div>
                        {canManage && p.role !== "host" && (
                          <div className="text-xs text-muted-foreground">{p.phone ? `WhatsApp ${p.phone}` : "No mobile number"}</div>
                        )}
                      </div>
                      {manage && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            aria-label={`Send the join link to ${p.name || p.email}`}
                            title="Send join link"
                            aria-expanded={sendTo?.id === p.id}
                            onClick={() =>
                              setSendTo(
                                sendTo?.id === p.id
                                  ? null
                                  : // A stored number keeps its own country code; the field accepts it as typed.
                                    { id: p.id, code: "+91", number: p.phone?.replace(/^\+91/, "") ?? "" },
                              )
                            }
                          >
                            <Send className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => revoke.mutate({ id, participantId: p.id })} aria-label="Remove">
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                    {manage && sendTo && sendTo.id === p.id && (
                      <div className="space-y-2 rounded-lg border p-2">
                        <div className="flex h-8">
                          <PhoneField
                            code={sendTo.code}
                            number={sendTo.number}
                            onCodeChange={(code) => setSendTo((v) => v && { ...v, code })}
                            onNumberChange={(number) => setSendTo((v) => v && { ...v, number })}
                            onSubmit={sendNow}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Sends a new join link on WhatsApp and email. Their earlier link stops working.
                        </p>
                        <Button size="sm" className="h-8 w-full" disabled={sendLink.isLoading} onClick={sendNow}>
                          {sendLink.isLoading && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />}
                          Send join link
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
              {canManage && open && (
                <div className="pt-1">
                  <PanelAddRow
                    organizationId={round.organizationId}
                    onAdd={(person) => invite.mutate({ id, people: [person] })}
                    exclude={participants.filter((p) => p.status !== "revoked").map((p) => String(p.email ?? "").toLowerCase())}
                    withRole={false}
                    compact
                    disabled={invite.isLoading}
                  />
                </div>
              )}
              {inviteLinks.map((l) => (
                <CopyField key={l.email} label={l.email} value={l.link} />
              ))}
            </CardContent>
          </Card>

          {canManage && open && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Invite links</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Candidate link for the interviewee; partner link for any panelist to join. Rotating the candidate
                  link disables the previous one.
                </p>
                {(newLink || shareLinks.data) && (
                  <>
                    <CopyField label="Candidate" value={(newLink ?? shareLinks.data?.candidateLink)!} />
                    {shareLinks.data?.partnerLink && (
                      <CopyField label="Partner / panelist" value={shareLinks.data.partnerLink} />
                    )}
                  </>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => shareLinks.mutate({ id })}
                    disabled={shareLinks.isLoading}
                  >
                    <Link2 className="mr-1.5 h-3.5 w-3.5" />
                    {shareLinks.data || newLink ? "Refresh links" : "Show links"}
                  </Button>
                  {joinable && (
                    <ResendLinksButton
                      roundId={id}
                      candidatePhone={candidate?.phone ?? null}
                      panel={participants
                        .filter((p) => p.role !== "host" && p.status !== "revoked")
                        .map((p) => ({ id: p.id, name: String(p.name || p.email), phone: p.phone ?? null }))}
                      onSent={refresh}
                    />
                  )}
                  <Button size="sm" variant="ghost" onClick={() => rotate.mutate({ id })} disabled={rotate.isLoading}>
                    Rotate candidate link
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {q.data.scorecards.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Scorecards</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {q.data.scorecards.map((s) => (
                  <div key={s.id as string}>
                    <span className="font-medium">{(s.userName as string) || "Panelist"}</span>
                    <span className="text-muted-foreground"> · {String(s.recommendation ?? "").replace("_", " ")}</span>
                    {s.overallRating ? <span className="text-muted-foreground"> · {s.overallRating as number}/5</span> : null}
                    {s.strengths ? <p className="text-xs"><span className="font-semibold">Strengths:</span> {s.strengths as string}</p> : null}
                    {s.concerns ? <p className="text-xs"><span className="font-semibold">Concerns:</span> {s.concerns as string}</p> : null}
                    {s.comments ? <p className="text-xs text-muted-foreground">{s.comments as string}</p> : null}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {round.status === "ended" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Recording and snapshots</CardTitle>
          </CardHeader>
          <CardContent>
            <RoundTwoMedia id={id} />
          </CardContent>
        </Card>
      )}

      {round.status === "ended" && (live.data?.transcript.length ?? 0) > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Transcript</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[480px] space-y-1.5 overflow-y-auto text-sm">
            {live.data!.transcript.map((s) => (
              <p key={s.id as string}>
                <span className="font-medium">{s.speakerRole === "candidate" ? "Candidate" : (s.speakerName as string) || "Panelist"}:</span>{" "}
                {s.text as string}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "end" ? "End the interview for everyone?" : "Cancel this round 2?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "end"
                ? "Everyone is disconnected and the report starts generating in the background. After this, use Reschedule Round 2 for a fresh attempt with new room links."
                : "The candidate and panel links stop working."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm === "end") end.mutate({ id });
                else cancel.mutate({ id });
                setConfirm(null);
              }}
            >
              {confirm === "end" ? "End interview" : "Cancel interview"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
