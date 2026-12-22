import { chunkIds } from "@/lib/list-paging";
import { loadRoundMeta } from "../session-list-scan";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { admitParticipant, closeRoom, ensureRoom, listRoomIdentities, liveKitConfig, mintRoomToken, removeParticipant, sendToIdentities } from "@/lib/livekit";
import { TASK_PROMPT_MAX, TASK_STARTER_MAX, canControlBoards, checkSnapshot, normalizeTask } from "@/lib/round-two/boards";
import { deriveMaxRound } from "@/lib/round-two/round-filter";
import { rescheduleMode } from "@/lib/round-two/reschedule";
import {
  DATA_TOPICS,
  QUESTION_CATEGORIES,
  RECOMMENDATIONS,
  USER_IDENTITY_PREFIX,
  candidateIdentity,
  compareStyle,
  computeStyleMetrics,
  normalizePlan,
  userIdentity,
  type CopilotResult,
  describeAiError,
  type LiveScoring,
  type RoundTwoAiError,
  type Round1Context,
} from "@/lib/round-two/types";
import { panelSpeakerLabel } from "@/lib/round-two/speaker-names";
import { computePlannedTracking, computeQaOverview, normalizeActualQuestions } from "@/lib/round-two/actual-qa";
import { getSessionOverallScore, type SessionScoreInsights } from "@/lib/session-score";
import { appBaseUrl } from "../batch-access";
import {
  assertCanManage,
  hashRoundToken,
  isOpenRound,
  isProjectManager,
  requireDecisionManager,
  loadRoundAccess,
  newRoundToken,
  requireProjectManager,
  type RoundRow,
} from "../round-two/access";
import {
  askCandidateToShare,
  endTask,
  generateCodingTask,
  giveTask,
  listBankCodingTasks,
  listTasksWithAnswers,
  loadBoardReplay,
  saveBoardSnapshot,
} from "../round-two/boards";
import { buildRound1Context } from "../round-two/context";
import type { ReasoningStep } from "@/lib/ai/graph/types";
import { liveTranscriptEmptyHint } from "../round-two/agent-seen";
import { runCopilot } from "../round-two/copilot";
import { liveScoringEnabled, runLiveScoring } from "../round-two/live-score";
import { scheduleLine, sendRoundTwoEmail, type MailOutcome } from "../round-two/email";
import { generateQuestionPlan } from "../round-two/plan";
import { planChatErrorToTrpc } from "../round-two/plan-chat-errors";
import { compareBySpeechTime } from "@/lib/round-two/transcript-sources";
import { CRITERION_NOTE_MAX, sanitizeCriterionNotes, sanitizeRubricScores } from "@/lib/round-two/scorecard";
import { roundTwoMediaForView, type RoundTwoMediaView } from "../round-two/media";
import { runRoundTwoReport } from "../round-two/report";
import { canAddNextRound } from "@/lib/rounds/model";
import { loadPriorRounds, loadTimeline } from "../rounds/timeline";
import { approveRound1WithNextRound } from "@/lib/rounds/approve-with-next";
import { formatApprovalNextRoundDetails, normalizeWhatsappPhone } from "@/lib/messaging/templates";
import { sendNextRoundLinkWhatsapp, sendPanelInviteWhatsapp } from "../decline-rejection";
import { approveRound1Silently } from "../rounds/round1-approval";
import { hasProjectAccess, protectedProcedure, publicProcedure, router, getOrgMembership } from "../trpc";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { pathBelongsToOrganization } from "@/lib/tenant-storage";
import { FILES_BUCKET, signApplicationCv } from "../integrations/applications";
import { randomUUID } from "node:crypto";
import { signPanelGuestSession } from "@/lib/panel-guest-session";

const log = createLogger("router/roundTwo");

export const planItemSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().trim().min(1).max(1000),
  category: z.enum(QUESTION_CATEGORIES),
  rationale: z.string().max(500).optional(),
  followUps: z.array(z.string().max(500)).max(5).optional(),
  minutes: z.number().int().min(1).max(60).optional(),
});

const panelPersonSchema = z.object({
  email: z.string().email(),
  role: z.enum(["interviewer", "observer"]),
  /** WhatsApp number with country code. Omitted: the number already on file, if any. */
  phone: z.string().trim().max(24).optional(),
});
type PanelPerson = z.infer<typeof panelPersonSchema>;

const candidateLink = (token: string) => `${appBaseUrl()}/r2/c/${token}`;
const interviewerLink = (token: string) => `${appBaseUrl()}/r2/join/${token}`;

type RoundShareFields = RoundRow & {
  candidateTokenHash?: string;
  candidateInviteToken?: string | null;
  partnerInviteToken?: string | null;
  partnerInviteTokenHash?: string | null;
};

/** Never send token hashes or raw invite secrets to the browser. */
function publicRound(r: RoundRow) {
  const row = r as RoundShareFields;
  const {
    candidateTokenHash: _c,
    candidateInviteToken: _ci,
    partnerInviteToken: _pi,
    partnerInviteTokenHash: _ph,
    ...rest
  } = row;
  void _c;
  void _ci;
  void _pi;
  void _ph;
  return { ...rest, questionPlan: normalizePlan(r.questionPlan), round1Context: (r.round1Context ?? {}) as Round1Context };
}

async function persistCandidateToken(
  db: import("../context").Context["supabase"],
  roundId: string,
  token: string,
): Promise<string> {
  const { error } = await db
    .from("round_two_interviews")
    .update({ candidateTokenHash: hashRoundToken(token), candidateInviteToken: token, updatedAt: new Date().toISOString() })
    .eq("id", roundId);
  if (error && /candidateInviteToken|42703|PGRST204/.test(`${error.code} ${error.message}`)) {
    // Pre-migration 49: hash-only still works for auth; host can't re-reveal until migrated.
    await db.from("round_two_interviews").update({ candidateTokenHash: hashRoundToken(token), updatedAt: new Date().toISOString() }).eq("id", roundId);
  } else if (error) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
  }
  return candidateLink(token);
}

async function ensurePartnerToken(
  db: import("../context").Context["supabase"],
  round: RoundShareFields,
): Promise<string> {
  if (round.partnerInviteToken) return interviewerLink(round.partnerInviteToken);
  const token = newRoundToken();
  const patch = {
    partnerInviteToken: token,
    partnerInviteTokenHash: hashRoundToken(token),
    updatedAt: new Date().toISOString(),
  };
  const { error } = await db.from("round_two_interviews").update(patch).eq("id", round.id);
  if (error && /partnerInviteToken|42703|PGRST204/.test(`${error.code} ${error.message}`)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Apply db migration 49 (round-two share tokens) to enable partner invite links.",
    });
  }
  if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
  return interviewerLink(token);
}

async function profileName(db: import("../context").Context["supabase"], userId: string, fallback: string): Promise<string> {
  const { data } = await db.from("profiles").select("name").eq("id", userId).maybeSingle();
  return (data?.name as string | null)?.trim() || fallback;
}

type PanelInvite = { email: string; link: string; phone: string | null; delivery: MailOutcome; whatsapp: MailOutcome };

/** Email and WhatsApp one panel member their join link. */
async function messagePanelist(
  db: import("../context").Context["supabase"],
  round: RoundRow,
  invitedBy: string,
  candidateName: string | null,
  to: { email: string; role: "interviewer" | "observer"; name: string | null; phone: string | null },
  link: string,
  rescheduled?: { note?: string | null },
  notify = true,
): Promise<PanelInvite> {
  if (!notify) {
    const off: MailOutcome = { status: "skipped", error: "not selected" };
    return { email: to.email, link, phone: to.phone, delivery: off, whatsapp: off };
  }
  const delivery = await sendRoundTwoEmail(db, round.organizationId, {
    to: to.email,
    subject: `${rescheduled ? "Rescheduled interview panel invite" : "Interview panel invite"}: ${candidateName ?? round.title}`,
    lines: [
      `${invitedBy} invited you to join a round 2 interview panel for ${candidateName ?? "a candidate"} (${round.title}).`,
      ...(rescheduled ? ["This interview was rescheduled; use this new link."] : []),
      scheduleLine(round.scheduledAt, round.durationMin),
      ...(rescheduled?.note ? [`Note: ${rescheduled.note}`] : []),
      "Sign in with Google or your ResilienceSoft Interview account using this email address to join.",
    ],
    ctaUrl: link,
    ctaLabel: "Join the panel",
  });
  const whatsapp = await sendPanelInviteWhatsapp(db, round.organizationId, {
    name: to.name?.trim() || "there",
    phone: to.phone,
    invite: {
      kind: "panel_invite",
      candidateName,
      title: round.title,
      role: to.role,
      scheduledAt: round.scheduledAt,
      link,
      email: to.email,
      rescheduled: !!rescheduled,
      note: rescheduled?.note,
    },
  });
  return { email: to.email, link, phone: to.phone, delivery, whatsapp };
}

/**
 * Name and number of the organization member with this email. Accounts outside the organization
 * are never looked up: inviting an address must not reveal that person's number.
 */
async function panelProfile(db: import("../context").Context["supabase"], organizationId: string, email: string) {
  const none = { name: null as string | null, phone: null as string | null };
  const { data } = await db.from("profiles").select("id, name, phone").ilike("email", email.replace(/[\\%_]/g, "\\$&")).limit(1);
  const profile = data?.[0];
  if (!profile || !(await getOrgMembership(db, organizationId, profile.id as string))) return none;
  return { name: (profile.name as string | null) ?? null, phone: (profile.phone as string | null) ?? null };
}

async function inviteParticipants(
  db: import("../context").Context["supabase"],
  round: RoundRow,
  invitedBy: string,
  people: PanelPerson[],
  rescheduled?: { note?: string | null },
  notify = true,
): Promise<PanelInvite[]> {
  const out: PanelInvite[] = [];
  const { data: candidate } = await db.from("candidates").select("name").eq("id", round.candidateId).maybeSingle();
  for (const p of people) {
    const email = p.email.trim().toLowerCase();
    const token = newRoundToken();
    const { data: existing } = await db
      .from("round_two_participants")
      .select("id, role, phone")
      .eq("roundTwoId", round.id)
      .ilike("email", email)
      .maybeSingle();
    if (existing?.role === "host") continue;
    const profile = await panelProfile(db, round.organizationId, email);
    const phone = normalizeWhatsappPhone(p.phone) ?? (existing?.phone as string | null | undefined) ?? normalizeWhatsappPhone(profile.phone);
    const row = { email, role: p.role, phone, inviteTokenHash: hashRoundToken(token), status: "invited", userId: null };
    const { error } = existing
      ? await db.from("round_two_participants").update(row).eq("id", existing.id)
      : await db.from("round_two_participants").insert({ ...row, roundTwoId: round.id });
    if (error) {
      log.error("invite insert failed", round.id, error.message);
      continue;
    }
    out.push(
      await messagePanelist(db, round, invitedBy, (candidate?.name as string | null) ?? null, { email, role: p.role, name: profile.name, phone }, interviewerLink(token), rescheduled, notify),
    );
  }
  return out;
}

/**
 * New join link for someone already on the panel, sent again. Their account binding and status
 * stay; the link they had before stops working (only its hash is stored, so it can't be re-sent).
 */
async function resendToPanelist(
  db: import("../context").Context["supabase"],
  round: RoundRow,
  invitedBy: string,
  participantId: string,
  phoneInput: string | undefined,
  rescheduled?: { note?: string | null },
): Promise<PanelInvite> {
  const { data: p } = await db
    .from("round_two_participants")
    .select("id, email, name, role, status, phone")
    .eq("id", participantId)
    .eq("roundTwoId", round.id)
    .maybeSingle();
  if (!p || p.status === "revoked") throw new TRPCError({ code: "NOT_FOUND", message: "That person is no longer on the panel" });
  if (p.role === "host") throw new TRPCError({ code: "BAD_REQUEST", message: "The host already has access" });
  const email = (p.email as string).toLowerCase();
  const profile = await panelProfile(db, round.organizationId, email);
  const phone = normalizeWhatsappPhone(phoneInput) ?? (p.phone as string | null) ?? normalizeWhatsappPhone(profile.phone);
  const token = newRoundToken();
  const { error } = await db.from("round_two_participants").update({ inviteTokenHash: hashRoundToken(token), phone }).eq("id", p.id);
  if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
  const { data: candidate } = await db.from("candidates").select("name").eq("id", round.candidateId).maybeSingle();
  return messagePanelist(
    db,
    round,
    invitedBy,
    (candidate?.name as string | null) ?? null,
    { email, role: p.role === "observer" ? "observer" : "interviewer", name: (p.name as string | null) ?? profile.name, phone },
    interviewerLink(token),
    rescheduled,
  );
}

/** WhatsApp the candidate their join link: the shortlist wording, or the new time after a reschedule. */
async function sendCandidateWhatsapp(
  db: import("../context").Context["supabase"],
  round: RoundRow,
  cand: { name?: unknown; phone?: unknown },
  link: string,
  rescheduled?: { note?: string | null },
) {
  const { data } = await db.from("candidate_rounds").select('"roundNumber"').eq("roundTwoId", round.id).maybeSingle();
  return sendNextRoundLinkWhatsapp(db, round.organizationId, {
    name: (cand.name as string | null)?.trim() || "there",
    phone: cand.phone as string | null,
    nextRoundDetails: formatApprovalNextRoundDetails({
      scheduledAt: round.scheduledAt,
      durationMin: round.durationMin,
      candidateLink: link,
    }),
    round: { roundNumber: (data?.roundNumber as number | undefined) ?? 2, scheduledAt: round.scheduledAt, candidateLink: link },
    rescheduled: rescheduled ? { title: round.title, note: rescheduled.note } : undefined,
  });
}

type ScheduleInput = {
  title: string;
  scheduledAt: string | null;
  durationMin: number;
  interviewers: PanelPerson[];
  /** Send the candidate their link (WhatsApp and email). */
  emailCandidate: boolean;
  /** Message the panel. Default true. */
  notifyPanel?: boolean;
  /** These panelists were just added: a plain invite, even on a reschedule. */
  panelIsNew?: boolean;
  /** Set when this schedules a reschedule: changes the wording of the emails. */
  rescheduled?: { note?: string | null };
};
type RoundCtx = { supabase: import("../context").Context["supabase"]; user: { id: string; email: string } };

/** Sets time, new candidate/partner tokens and invites for an open round (shared by schedule and reschedule). */
async function scheduleRound(ctx: RoundCtx, r: RoundRow, input: ScheduleInput) {
    const token = newRoundToken();
    const partnerToken = (r as RoundShareFields).partnerInviteToken ?? newRoundToken();
    const schedulePatch = {
      title: input.title,
      scheduledAt: input.scheduledAt,
      durationMin: input.durationMin,
      status: r.status === "draft" ? "scheduled" : r.status,
      candidateTokenHash: hashRoundToken(token),
      candidateInviteToken: token,
      partnerInviteToken: partnerToken,
      partnerInviteTokenHash: hashRoundToken(partnerToken),
      updatedAt: new Date().toISOString(),
    };
    let { data: updated, error } = await ctx.supabase
      .from("round_two_interviews")
      .update(schedulePatch)
      .eq("id", r.id)
      .select("*")
      .single();
    if (error && /candidateInviteToken|partnerInviteToken|42703|PGRST204/.test(`${error.code} ${error.message}`)) {
      ({ data: updated, error } = await ctx.supabase
        .from("round_two_interviews")
        .update({
          title: schedulePatch.title,
          scheduledAt: schedulePatch.scheduledAt,
          durationMin: schedulePatch.durationMin,
          status: schedulePatch.status,
          candidateTokenHash: schedulePatch.candidateTokenHash,
          updatedAt: schedulePatch.updatedAt,
        })
        .eq("id", r.id)
        .select("*")
        .single());
    }
    if (error || !updated) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error?.message });
    const round = updated as RoundRow;
    const hostName = await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
    const invites = await inviteParticipants(
      ctx.supabase,
      round,
      hostName,
      input.interviewers.filter((p) => p.email.toLowerCase() !== ctx.user.email.toLowerCase()),
      input.panelIsNew ? undefined : input.rescheduled,
      input.notifyPanel ?? true,
    );

    const link = candidateLink(token);
    let candidateDelivery: MailOutcome = { status: "skipped" };
    let candidateWhatsapp: MailOutcome = { status: "skipped" };
    const { data: cand } = await ctx.supabase.from("candidates").select("name, email, phone").eq("id", round.candidateId).maybeSingle();
    if (input.emailCandidate && cand) {
      candidateWhatsapp = await sendCandidateWhatsapp(ctx.supabase, round, cand, link, input.rescheduled);
    }
    if (input.emailCandidate && cand?.email) {
      candidateDelivery = await sendRoundTwoEmail(ctx.supabase, round.organizationId, {
        to: cand.email as string,
        toName: cand.name as string,
        subject: input.rescheduled ? `Your interview has been rescheduled: ${round.title}` : `Your next interview: ${round.title}`,
        lines: [
          `Hi ${cand.name},`,
          input.rescheduled
            ? "Your live video interview has been rescheduled. Please use the new link below; any earlier link no longer works."
            : "Congratulations on clearing the first round. You're invited to a live video interview with our team.",
          scheduleLine(round.scheduledAt, round.durationMin),
          ...(input.rescheduled?.note ? [`Note from the team: ${input.rescheduled.note}`] : []),
          "Use a laptop with a camera and microphone, in a quiet place. Open the link a few minutes early to check your devices.",
        ],
        ctaUrl: link,
        ctaLabel: "Join the interview",
      });
    }
    return {
      candidateLink: link,
      candidateDelivery,
      candidateWhatsapp,
      candidatePhone: (cand?.phone as string | null) ?? null,
      invites,
    };
}

type Db = import("../context").Context["supabase"];
type AttemptRow = { id: string; rescheduledFromId?: string | null } & Record<string, unknown>;

/**
 * Keep the attempts of round 2 only. A round 3+ manual round is also a `round_two_interviews`
 * row: its latest attempt is linked from `candidate_rounds` and earlier attempts chain back via
 * `rescheduledFromId`, so both are dropped. Rows without a link (legacy) count as round 2.
 */
async function onlyRoundTwoAttempts<T extends AttemptRow>(db: Db, candidateId: string, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const { data: links } = await db
    .from("candidate_rounds")
    .select('"roundTwoId"')
    .eq("candidateId", candidateId)
    .gte("roundNumber", 3)
    .not("roundTwoId", "is", null);
  const later = new Set((links ?? []).map((l) => l.roundTwoId as string));
  if (later.size === 0) return rows;
  const parent = new Map(rows.map((r) => [r.id, r.rescheduledFromId ?? null]));
  // Walk each later round back through its reschedules.
  for (const start of [...later]) {
    let cur = parent.get(start) ?? null;
    for (let guard = 0; cur && guard < 50; guard++) {
      later.add(cur);
      cur = parent.get(cur) ?? null;
    }
  }
  return rows.filter((r) => !later.has(r.id));
}

function describeCodingTaskError(err: unknown): string {
  const reason = describeAiError(err);
  return /took too long/.test(reason) ? "it took too long to answer. Try again or type one." : reason;
}

export const roundTwoRouter = router({
  /** Approved candidates in a project, with their latest round 2 (if any). */
  watchlist: protectedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) => {
    if (!(await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id))) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    const { data: interviews } = await ctx.supabase.from("interviews").select("id, title").eq("projectId", input.projectId);
    const ids = (interviews ?? []).map((i) => i.id as string);
    if (ids.length === 0) return { candidates: [] };
    const titles = new Map((interviews ?? []).map((i) => [i.id as string, i.title as string]));

    const { data: rows } = await ctx.supabase
      .from("candidates")
      .select(
        'id, name, email, phone, "interviewId", "sessionId", "decisionStatus", "watchlistedAt", "updatedAt", session:sessions!candidates_sessionId_fkey(id, insights, "completedAt")',
      )
      .in("interviewId", ids)
      .eq("decisionStatus", "approved")
      .is("watchlistDismissedAt", null)
      .order("updatedAt", { ascending: false })
      .limit(300);

    const candidateIds = (rows ?? []).map((r) => r.id as string);
    const { data: rounds } = candidateIds.length
      ? await ctx.supabase
          .from("round_two_interviews")
          .select('id, "candidateId", status, "scheduledAt", "reportStatus", report, "createdAt"')
          .in("candidateId", candidateIds)
          .order("createdAt", { ascending: false })
      : { data: [] };
    const latest = new Map<string, NonNullable<typeof rounds>[number]>();
    for (const r of rounds ?? []) if (!latest.has(r.candidateId as string)) latest.set(r.candidateId as string, r);

    return {
      candidates: (rows ?? []).map((r) => {
        const session = r.session as unknown as { id: string; insights: unknown; completedAt: string | null } | null;
        const rt = latest.get(r.id as string);
        return {
          id: r.id as string,
          name: r.name as string,
          email: (r.email as string | null) ?? null,
          interviewId: r.interviewId as string,
          interviewTitle: titles.get(r.interviewId as string) ?? "",
          sessionId: session?.id ?? (r.sessionId as string | null) ?? null,
          round1Score: getSessionOverallScore(session?.insights as SessionScoreInsights),
          round1CompletedAt: session?.completedAt ?? null,
          approvedAt: (r.watchlistedAt as string | null) ?? (r.updatedAt as string),
          roundTwo: rt
            ? {
                id: rt.id as string,
                status: rt.status as string,
                scheduledAt: rt.scheduledAt as string | null,
                reportStatus: rt.reportStatus as string,
                recommendation: ((rt.report as { recommendation?: string } | null)?.recommendation ?? null) as string | null,
              }
            : null,
        };
      }),
    };
  }),

  dismissFromWatchlist: protectedProcedure
    .input(z.object({ candidateId: z.string(), dismissed: z.boolean().default(true) }))
    .mutation(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("id, interview:interviews!inner(projectId, project:projects!inner(organizationId))")
        .eq("id", input.candidateId)
        .maybeSingle();
      if (!c) throw new TRPCError({ code: "NOT_FOUND" });
      const iv = c.interview as unknown as { projectId: string; project: { organizationId: string } };
      await requireProjectManager(ctx.supabase, iv.project.organizationId, iv.projectId, ctx.user.id);
      await ctx.supabase
        .from("candidates")
        .update({ watchlistDismissedAt: input.dismissed ? new Date().toISOString() : null })
        .eq("id", input.candidateId);
      return { ok: true };
    }),

  /** Latest round 2 for a candidate (draft or live), for the session-list side panel. */
  forCandidate: protectedProcedure.input(z.object({ candidateId: z.string() })).query(async ({ ctx, input }) => {
    const { data: c } = await ctx.supabase
      .from("candidates")
      .select("id, interview:interviews!inner(projectId)")
      .eq("id", input.candidateId)
      .maybeSingle();
    if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
    const projectId = (c.interview as unknown as { projectId: string }).projectId;
    if (!(await hasProjectAccess(ctx.supabase, projectId, ctx.user.id))) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    const { data: rows } = await ctx.supabase
      .from("round_two_interviews")
      .select('id, status, "scheduledAt", "reportStatus", title, "rescheduledFromId"')
      .eq("candidateId", input.candidateId)
      .order("createdAt", { ascending: false })
      .limit(20);
    // Round 2 only: rounds 3+ are also manual interviews but must not read as "Round 2".
    const rt = (await onlyRoundTwoAttempts(ctx.supabase, input.candidateId, (rows ?? []) as AttemptRow[]))[0];
    if (!rt) return null;
    return {
      id: rt.id as string,
      status: rt.status as string,
      scheduledAt: rt.scheduledAt as string | null,
      reportStatus: rt.reportStatus as string,
      title: rt.title as string,
    };
  }),

  /**
   * Can the caller create Round 2 for this candidate (same check as createDraft), and the
   * candidate's decision. Drives the "Create Round 2" button on the session details screen.
   */
  createEligibility: protectedProcedure.input(z.object({ candidateId: z.string() })).query(async ({ ctx, input }) => {
    const { data: c } = await ctx.supabase
      .from("candidates")
      .select('id, "decisionStatus", interview:interviews!inner(projectId, project:projects!inner(organizationId))')
      .eq("id", input.candidateId)
      .maybeSingle();
    if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
    const iv = c.interview as unknown as { projectId: string; project: { organizationId: string } };
    if (!(await hasProjectAccess(ctx.supabase, iv.projectId, ctx.user.id))) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    const canManage = await isProjectManager(ctx.supabase, iv.project.organizationId, iv.projectId, ctx.user.id);
    return { canManage, decisionStatus: ((c as { decisionStatus?: string | null }).decisionStatus ?? "none") as string };
  }),

  /**
   * Every Round 2 attempt for a candidate (newest first) with the facts the details
   * screen's round switcher needs. Lightweight: no report body, no tokens.
   */
  roundsForCandidate: protectedProcedure.input(z.object({ candidateId: z.string() })).query(async ({ ctx, input }) => {
    const { data: c } = await ctx.supabase
      .from("candidates")
      .select("id, interview:interviews!inner(projectId)")
      .eq("id", input.candidateId)
      .maybeSingle();
    if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
    const projectId = (c.interview as unknown as { projectId: string }).projectId;
    if (!(await hasProjectAccess(ctx.supabase, projectId, ctx.user.id))) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    const { data: rows } = await ctx.supabase
      .from("round_two_interviews")
      .select('id, title, status, "reportStatus", "scheduledAt", "startedAt", "endedAt", "createdAt", "durationMin", report, "rescheduledFromId"')
      .eq("candidateId", input.candidateId)
      .order("createdAt", { ascending: false })
      .limit(40);
    const data = (await onlyRoundTwoAttempts(ctx.supabase, input.candidateId, (rows ?? []) as AttemptRow[])).slice(0, 20);
    return data.map((r) => {
      const rep = (r.report ?? null) as { overallScore?: number; recommendation?: string } | null;
      return {
        id: r.id as string,
        title: (r.title as string) ?? "",
        status: r.status as string,
        reportStatus: (r.reportStatus as string) ?? "none",
        scheduledAt: (r.scheduledAt as string | null) ?? null,
        startedAt: (r.startedAt as string | null) ?? null,
        endedAt: (r.endedAt as string | null) ?? null,
        createdAt: (r.createdAt as string | null) ?? null,
        durationMin: (r.durationMin as number | null) ?? null,
        overallScore: typeof rep?.overallScore === "number" ? rep.overallScore : null,
        recommendation: rep?.recommendation ?? null,
      };
    });
  }),

  /** Round 2 interviews in a project (newest first). */
  list: protectedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) => {
    if (!(await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id))) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    const { data } = await ctx.supabase
      .from("round_two_interviews")
      .select('id, title, status, "scheduledAt", "durationMin", "reportStatus", report, "createdAt", candidate:candidates!inner(id, name)')
      .eq("projectId", input.projectId)
      .neq("status", "draft")
      .order("createdAt", { ascending: false })
      .limit(200);
    // Strip full report blob — list only needs recommendation string.
    return (data ?? []).map((r) => ({
      id: r.id as string,
      title: r.title as string,
      status: r.status as string,
      scheduledAt: r.scheduledAt as string | null,
      durationMin: r.durationMin as number,
      reportStatus: r.reportStatus as string,
      recommendation: ((r.report as { recommendation?: string } | null)?.recommendation ?? null) as string | null,
      candidate: r.candidate as unknown as { id: string; name: string },
    }));
  }),

  /** Meta for list round filters: max round + which candidates/interviews have R2. */
  projectRoundMeta: protectedProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      if (!(await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id))) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      // Every round in the project (chunked scan; the old 1000-row cap silently dropped some).
      const { r2ByCandidateId, r2CandidateIds } = await loadRoundMeta(ctx.supabase, [input.projectId]);
      let r2InterviewIds: string[] = [];
      if (r2CandidateIds.length > 0) {
        const ids = new Set<string>();
        // Chunked so the id list never overflows the request URL.
        for (const chunk of chunkIds(r2CandidateIds)) {
          const { data: cands } = await ctx.supabase.from("candidates").select("interviewId").in("id", chunk);
          for (const c of cands ?? []) if (c.interviewId) ids.add(c.interviewId as string);
        }
        r2InterviewIds = [...ids];
      }
      return {
        maxRound: deriveMaxRound(r2CandidateIds),
        r2CandidateIds,
        r2InterviewIds,
        r2ByCandidateId,
      };
    }),

  /** Rounds the caller was invited to (any org) — for external panelists' landing. */
  myInvites: protectedProcedure.query(async ({ ctx }) => {
    const { data } = await ctx.supabase
      .from("round_two_participants")
      .select('role, status, round:round_two_interviews!inner(id, title, status, "scheduledAt")')
      .eq("userId", ctx.user.id)
      .neq("status", "revoked");
    return (data ?? []).map((p) => ({ role: p.role as string, ...(p.round as unknown as { id: string; title: string; status: string; scheduledAt: string | null }) }));
  }),

  /** Start (or resume) a draft for a candidate: snapshots round 1 context for the AI. */
  createDraft: protectedProcedure
    .input(
      z
        .object({
          candidateId: z.string().optional(),
          sessionId: z.string().optional(),
          /**
           * "Approve & create Round 2": approve Round 1 in the same call (needs "Manage decisions").
           * Shortlist WhatsApp / email are NOT sent (deferShortlist semantics).
           */
          approveRound1: z.boolean().optional(),
        })
        .refine((v) => v.candidateId || v.sessionId, "candidateId or sessionId is required"),
    )
    .mutation(async ({ ctx, input }) => {
      let candidateId = input.candidateId;
      if (!candidateId && input.sessionId) {
        const { data: s } = await ctx.supabase.from("sessions").select('"candidateId"').eq("id", input.sessionId).maybeSingle();
        candidateId = (s?.candidateId as string | null) ?? undefined;
        if (!candidateId) {
          const { data: byLink } = await ctx.supabase.from("candidates").select("id").eq("sessionId", input.sessionId).maybeSingle();
          candidateId = (byLink?.id as string | undefined) ?? undefined;
        }
      }
      if (!candidateId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Round 2 needs a candidate record. Add this person as a candidate first." });
      }
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select('id, name, "sessionId", interview:interviews!inner(id, title, projectId, project:projects!inner(organizationId))')
        .eq("id", candidateId)
        .maybeSingle();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const iv = c.interview as unknown as { id: string; title: string; projectId: string; project: { organizationId: string } };
      await requireProjectManager(ctx.supabase, iv.project.organizationId, iv.projectId, ctx.user.id);

      const { data: existing } = await ctx.supabase
        .from("round_two_interviews")
        .select("id")
        .eq("candidateId", candidateId)
        .eq("status", "draft")
        .eq("hostUserId", ctx.user.id)
        .maybeSingle();
      if (existing) {
        const { data: link } = await ctx.supabase.from("candidate_rounds").select("roundNumber").eq("roundTwoId", existing.id as string).maybeSingle();
        const existingNumber = (link?.roundNumber as number | undefined) ?? 2;
        // Resuming a Round 2 draft from "Approve & create Round 2": still approve Round 1.
        let approvedRound1 = false;
        if (input.approveRound1 && existingNumber === 2) {
          const r1 = (await loadTimeline(ctx.supabase, candidateId)).find((r) => r.roundNumber === 1);
          if (r1?.decision === "none") {
            await requireDecisionManager(ctx.supabase, iv.project.organizationId, iv.projectId, ctx.user.id);
            await approveRound1Silently(ctx.supabase, candidateId, input.sessionId ?? (c.sessionId as string | null) ?? null);
            approvedRound1 = true;
          }
        }
        return { id: existing.id as string, roundNumber: existingNumber, approvedRound1 };
      }

      // Next rounds: which round number is this? Every next round needs the previous round
      // approved (Round 1 included). "Approve & create Round 2" approves Round 1 in this call.
      // A cancelled / no-show manual round is replaced in place.
      const timeline = await loadTimeline(ctx.supabase, candidateId);
      const round1 = timeline.find((r) => r.roundNumber === 1);
      // Also when Round 2 was cancelled / no-show and is replaced in place: that does not lock
      // Round 1, so "Approve & create Round 2" must still approve it (else 409 "Approve round 1…").
      const approveNow = approveRound1WithNextRound(input.approveRound1, timeline);
      if (input.approveRound1 && round1?.decision === "rejected" && !timeline.some((r) => r.roundNumber > 2)) {
        throw new TRPCError({ code: "CONFLICT", message: "Round 1 was rejected. Reopen it before adding Round 2." });
      }
      if (approveNow) await requireDecisionManager(ctx.supabase, iv.project.organizationId, iv.projectId, ctx.user.id);
      const gate = canAddNextRound(approveNow ? timeline.map((r) => (r.roundNumber === 1 ? { ...r, decision: "approved" as const } : r)) : timeline);
      if (!gate.ok) throw new TRPCError({ code: "CONFLICT", message: gate.reason });
      const roundNumber = gate.roundNumber;
      const replaceRoundId = gate.replaces ? timeline.find((r) => r.roundNumber === roundNumber)?.id ?? null : null;
      // Approve first: a Round 2 never exists without the Round 1 approval it depends on. If the
      // draft insert below fails, the candidate is simply approved with no Round 2 yet (a valid state).
      if (approveNow) await approveRound1Silently(ctx.supabase, candidateId, input.sessionId ?? (c.sessionId as string | null) ?? null);

      const sessionId = input.sessionId ?? (c.sessionId as string | null) ?? null;
      const round1Context = await buildRound1Context(ctx.supabase, iv.project.organizationId, candidateId, sessionId, { userId: ctx.user.id });
      if (roundNumber > 2) {
        const priorRounds = await loadPriorRounds(ctx.supabase, candidateId, roundNumber);
        if (priorRounds.length) round1Context.priorRounds = priorRounds;
      }
      const id = crypto.randomUUID();
      const candToken = newRoundToken();
      const partnerToken = newRoundToken();
      const baseRow = {
        id,
        organizationId: iv.project.organizationId,
        projectId: iv.projectId,
        candidateId,
        sourceSessionId: sessionId,
        hostUserId: ctx.user.id,
        title: `Round ${roundNumber} · ${iv.title}`,
        status: "draft",
        livekitRoom: `r2-${id}`,
        candidateTokenHash: hashRoundToken(candToken),
        candidateInviteToken: candToken,
        partnerInviteToken: partnerToken,
        partnerInviteTokenHash: hashRoundToken(partnerToken),
        round1Context,
      };
      let { error } = await ctx.supabase.from("round_two_interviews").insert(baseRow);
      if (error && /candidateInviteToken|partnerInviteToken|42703|PGRST204/.test(`${error.code} ${error.message}`)) {
        ({ error } = await ctx.supabase.from("round_two_interviews").insert({
          id: baseRow.id,
          organizationId: baseRow.organizationId,
          projectId: baseRow.projectId,
          candidateId: baseRow.candidateId,
          sourceSessionId: baseRow.sourceSessionId,
          hostUserId: baseRow.hostUserId,
          title: baseRow.title,
          status: baseRow.status,
          livekitRoom: baseRow.livekitRoom,
          candidateTokenHash: baseRow.candidateTokenHash,
          round1Context: baseRow.round1Context,
        }));
      }
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      // Link it into the candidate's round chain (replace a cancelled round, or add the next number).
      const linked = replaceRoundId
        ? await ctx.supabase
            .from("candidate_rounds")
            .update({
              kind: "manual",
              roundTwoId: id,
              aiMode: null,
              aiInterviewId: null,
              aiCandidateId: null,
              cancelledAt: null,
              decision: null,
              decidedAt: null,
              decidedBy: null,
              decisionReason: null,
              decisionNotifiedAt: null,
              updatedAt: new Date().toISOString(),
            })
            .eq("id", replaceRoundId)
        : await ctx.supabase.from("candidate_rounds").insert({
            organizationId: iv.project.organizationId,
            projectId: iv.projectId,
            candidateId,
            roundNumber,
            kind: "manual",
            roundTwoId: id,
            createdBy: ctx.user.id,
          });
      if (linked.error) {
        await ctx.supabase.from("round_two_interviews").delete().eq("id", id);
        throw new TRPCError({
          code: linked.error.code === "23505" ? "CONFLICT" : "INTERNAL_SERVER_ERROR",
          message: linked.error.code === "23505" ? "A round was just added for this candidate. Refresh." : linked.error.message,
        });
      }
      const hostEmail = ctx.user.email.toLowerCase();
      await ctx.supabase.from("round_two_participants").insert({
        roundTwoId: id,
        userId: ctx.user.id,
        email: hostEmail,
        name: await profileName(ctx.supabase, ctx.user.id, hostEmail),
        role: "host",
        status: "accepted",
      });
      return { id, roundNumber, approvedRound1: approveNow };
    }),

  /** Panel view of one round (no secrets). */
  get: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    const r = access.round;
    const [{ data: candidateRow }, { data: participants }, { data: cards }] = await Promise.all([
      ctx.supabase.from("candidates").select('id, name, email, phone, "interviewId", "sessionId"').eq("id", r.candidateId).maybeSingle(),
      ctx.supabase
        .from("round_two_participants")
        .select('id, "userId", email, name, role, status, "joinedAt", phone')
        .eq("roundTwoId", r.id)
        .neq("status", "revoked")
        .order("createdAt", { ascending: true }),
      ctx.supabase.from("round_two_scorecards").select("*").eq("roundTwoId", r.id),
    ]);
    const fallbackCandidate =
      !candidateRow && r.candidateId
        ? (await supabaseAdmin.from("candidates").select("id, name").eq("id", r.candidateId).maybeSingle()).data
        : null;
    const candidate = (
      candidateRow ??
      (fallbackCandidate
        ? {
            id: fallbackCandidate.id as string,
            name: (fallbackCandidate.name as string | null) ?? null,
            email: null,
            phone: null,
            interviewId: null,
            sessionId: null,
          }
        : null)
    ) as {
      id: string;
      name: string | null;
      email: string | null;
      phone: string | null;
      interviewId: string | null;
      sessionId: string | null;
    } | null;
    const mine = (cards ?? []).find((c) => c.userId === ctx.user.id) ?? null;
    const canSeeOthers = access.canManage && r.status === "ended" ? true : !!mine?.submittedAt;
    return {
      round: publicRound(r),
      candidate,
      participants: await Promise.all(
          (participants ?? []).map(async (p) => ({
            ...p,
            phone: !access.canManage
              ? null
              : ((p.phone as string | null) ??
                normalizeWhatsappPhone((await panelProfile(ctx.supabase, access.round.organizationId, p.email as string)).phone)),
          })),
        ),
      myRole: access.role,
      canManage: access.canManage,
      liveKitConfigured: !!liveKitConfig(),
      myScorecard: mine,
      scorecards: canSeeOthers ? (cards ?? []).filter((c) => c.submittedAt) : [],
    };
  }),

  /** Round 2 recording (candidate-side audio) and camera snapshots, as short-lived signed URLs. */
  media: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    const r = access.round;
    if (r.status !== "ended" && r.status !== "live") return { recording: null, recordingPending: false, snapshots: [] } satisfies RoundTwoMediaView;
    try {
      return await roundTwoMediaForView({ ...r, recordingUrl: (r as { recordingUrl?: string | null }).recordingUrl ?? null });
    } catch (err) {
      log.warn("round 2 media list failed", input.id, err instanceof Error ? err.message : err);
      return { recording: null, recordingPending: false, snapshots: [] } satisfies RoundTwoMediaView;
    }
  }),

  /** Candidate's CV for any panelist on this Round 2 (including external/guest panelists). */
  candidateCv: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    const r = access.round;
    if (!r.candidateId) throw new TRPCError({ code: "NOT_FOUND", message: "No candidate linked to this round" });
    const { data: c } = await supabaseAdmin
      .from("candidates")
      .select("id, profile, name")
      .eq("id", r.candidateId)
      .maybeSingle();
    if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });

    const { data: appRows } = await supabaseAdmin
      .from("applications")
      .select("files")
      .eq("candidateId", r.candidateId)
      .order("createdAt", { ascending: false })
      .limit(1);
    const app = Array.isArray(appRows) ? appRows[0] : appRows;
    if (app?.files) {
      const signed = await signApplicationCv(
        app.files as Record<string, { name: string; size: number; type: string; path: string }[]>,
        r.organizationId,
      );
      if (signed) return { ...signed, markdown: null as string | null };
    }

    const profile = (c.profile ?? null) as {
      cvPath?: string;
      cvType?: string;
      fileName?: string;
      resumeMarkdown?: string;
    } | null;

    if (profile?.cvPath && pathBelongsToOrganization(profile.cvPath, r.organizationId)) {
      const { data, error } = await supabaseAdmin.storage.from(FILES_BUCKET).createSignedUrl(profile.cvPath, 3600);
      if (!error && data?.signedUrl) {
        return {
          name: profile.fileName || "resume",
          url: data.signedUrl,
          type: profile.cvType || "application/octet-stream",
          markdown: null as string | null,
        };
      }
    }

    const markdown = profile?.resumeMarkdown?.trim() || (r.round1Context as { resumeMarkdown?: string } | null)?.resumeMarkdown?.trim();
    if (markdown) {
      return {
        name: profile?.fileName || `${c.name || "candidate"}-resume.md`,
        url: null as string | null,
        type: "text/markdown",
        markdown,
      };
    }

    throw new TRPCError({ code: "NOT_FOUND", message: "No resume on file for this candidate" });
  }),

  /** Live panel feed: transcript, latest copilot output, notes, style signals. */
  live: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    const r = access.round;
    const [{ data: segs }, { data: parts }, { data: events }, { data: notes }, { data: aiMeta }, { data: asks }] = await Promise.all([
      ctx.supabase
        .from("round_two_transcript")
        .select('id, "speakerRole", "speakerName", "participantId", text, "startMs", "endMs"')
        .eq("roundTwoId", r.id)
        .order("startMs", { ascending: false })
        // Live UI: keep the payload small. Ended: the whole transcript (read-only view in the report).
        .limit(r.status === "ended" ? 3000 : 120),
      ctx.supabase
        .from("round_two_participants")
        .select('"userId", name, email, role, status')
        .eq("roundTwoId", r.id),
      ctx.supabase
        .from("round_two_ai_events")
        .select("id, kind, trigger, payload, \"createdAt\"")
        .eq("roundTwoId", r.id)
        .eq("kind", "suggestions")
        .order("createdAt", { ascending: false })
        .limit(10),
      ctx.supabase
        .from("round_two_notes")
        .select('id, "authorUserId", "authorName", body, visibility, kind, "offsetMs", "createdAt"')
        .eq("roundTwoId", r.id)
        .or(`visibility.eq.shared,authorUserId.eq.${ctx.user.id}`)
        .order("createdAt", { ascending: false })
        .limit(80),
      ctx.supabase
        .from("round_two_ai_events")
        .select('kind, payload, "createdAt"')
        .eq("roundTwoId", r.id)
        .in("kind", ["scores", "error"])
        .order("createdAt", { ascending: false })
        .limit(10),
      // Panel questions and answers: kept apart so automatic runs never push them out of the chat.
      ctx.supabase
        .from("round_two_ai_events")
        .select("id, kind, trigger, payload, \"createdAt\"")
        .eq("roundTwoId", r.id)
        .eq("kind", "suggestions")
        .eq("trigger", "ask")
        .order("createdAt", { ascending: false })
        .limit(100),
    ]);
    // Speech-time order (rows arrive out of order from the agent and the per-track part STT).
    const transcript = [...(segs ?? [])]
      .map((s) => ({
        ...s,
        speakerName:
          s.speakerRole === "candidate"
            ? "Candidate"
            : panelSpeakerLabel(parts ?? [], s.participantId as string | null, s.speakerName as string | null),
      }))
      .sort(compareBySpeechTime);
    const notesAsc = [...(notes ?? [])].reverse();
    const latestScores = (aiMeta ?? []).find((e) => e.kind === "scores");
    const latestSuggestionAt = (events ?? [])[0]?.createdAt as string | undefined;
    // Show an error only if nothing succeeded after it (per stage).
    const aiErrors = (aiMeta ?? [])
      .filter((e) => e.kind === "error")
      .map((e) => ({ ...(e.payload as RoundTwoAiError), at: e.createdAt as string }))
      .filter((e) => {
        const okAt = e.stage === "scoring" ? (latestScores?.createdAt as string | undefined) : latestSuggestionAt;
        return !okAt || okAt < e.at;
      });
    const aiError = aiErrors[0] ?? null;
    const r1 = (r.round1Context ?? {}) as Round1Context;
    const styleR1 = computeStyleMetrics(r1.candidateAnswers ?? []);
    const styleR2 = computeStyleMetrics(
      transcript
        .filter((s) => s.speakerRole === "candidate")
        .map((s) => ({ speakerRole: "candidate" as const, text: s.text as string, startMs: s.startMs as number, endMs: s.endMs as number })),
    );
    const copilot = (events ?? []).map((e) => ({
      id: e.id as string,
      trigger: e.trigger as string,
      createdAt: e.createdAt as string,
      ...(e.payload as CopilotResult & { ask?: { text: string; by: string } | null; steps?: ReasoningStep[] }),
    }));
    return {
      status: r.status,
      startedAt: r.startedAt,
      candidateAdmittedAt: r.candidateAdmittedAt,
      liveSummary: r.liveSummary,
      coveredQuestionIds: r.coveredQuestionIds ?? [],
      transcript,
      /** Why live transcript is empty (agent down / STT / waiting for speech). */
      transcriptEmptyHint:
        r.status === "live" && transcript.length === 0 ? await liveTranscriptEmptyHint(r.organizationId) : null,
      copilot,
      copilotChat: (asks ?? [])
        .map((e) => {
          const p = e.payload as CopilotResult & { ask?: { text: string; by: string } | null };
          return { id: e.id as string, createdAt: e.createdAt as string, ask: p.ask ?? null, answer: p.answer ?? null, suggestions: p.suggestions ?? [] };
        })
        .reverse(),
      flags: copilot.flatMap((c) => c.flags ?? []),
      liveScores: latestScores ? { ...(latestScores.payload as LiveScoring), at: latestScores.createdAt as string } : null,
      liveScoringEnabled: liveScoringEnabled(),
      aiError,
      notes: notesAsc,
      style: { round1: styleR1, round2: styleR2, notes: compareStyle(styleR1, styleR2) },
    };
  }),

  /** AI chat that builds / edits the question plan. */
  planChat: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        instruction: z.string().trim().max(4000),
        history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) })).max(40),
        durationMin: z.number().int().min(10).max(240).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      const r = access.round;
      try {
        const context = (r.round1Context ?? {}) as Round1Context;
        const out = await generateQuestionPlan({
          roundTwoId: r.id,
          organizationId: r.organizationId,
          userId: ctx.user.id,
          context,
          durationMin: input.durationMin ?? r.durationMin,
          currentPlan: normalizePlan(r.questionPlan),
          history: input.history,
          instruction: input.instruction,
        });
        const cacheClaims = !context.cvClaims?.length && out.cvClaims.length > 0;
        await ctx.supabase
          .from("round_two_interviews")
          .update({
            questionPlan: out.plan,
            ...(cacheClaims ? { round1Context: { ...context, cvClaims: out.cvClaims } } : {}),
            updatedAt: new Date().toISOString(),
          })
          .eq("id", r.id);
        return { reply: out.reply, plan: out.plan, gaps: out.gaps, steps: out.steps, runId: out.runId };
      } catch (err) {
        const mapped = planChatErrorToTrpc(err);
        log.warn(
          "planChat failed",
          r.id,
          `code=${mapped.code}`,
          (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300),
        );
        throw mapped;
      }
    }),

  updatePlan: protectedProcedure
    .input(z.object({ id: z.string(), plan: z.array(planItemSchema).max(40) }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      await ctx.supabase
        .from("round_two_interviews")
        .update({ questionPlan: input.plan, updatedAt: new Date().toISOString() })
        .eq("id", input.id);
      return { ok: true };
    }),

  /** Draft → scheduled: sets details, invites panel, returns the candidate link once. */
  schedule: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        title: z.string().trim().min(1).max(200),
        scheduledAt: z.string().datetime().nullable(),
        durationMin: z.number().int().min(10).max(240),
        interviewers: z.array(panelPersonSchema).max(15),
        emailCandidate: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      const r = access.round;
      if (!isOpenRound(r.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "This interview is already closed" });
      return scheduleRound(ctx, r, input);
    }),

  invite: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        people: z.array(panelPersonSchema).min(1).max(15),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      if (!isOpenRound(access.round.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "This interview is closed" });
      const hostName = await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
      return { invites: await inviteParticipants(ctx.supabase, access.round, hostName, input.people) };
    }),

  /** Send a panel member their join link again (WhatsApp and email), optionally to a new number. */
  resendPanelInvite: protectedProcedure
    .input(z.object({ id: z.string(), participantId: z.string(), phone: z.string().trim().max(24).optional() }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      if (!isOpenRound(access.round.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "This interview is closed" });
      const hostName = await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
      return resendToPanelist(ctx.supabase, access.round, hostName, input.participantId, input.phone);
    }),

  revokeParticipant: protectedProcedure
    .input(z.object({ id: z.string(), participantId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      const { data: p } = await ctx.supabase
        .from("round_two_participants")
        .select('id, "userId", role')
        .eq("id", input.participantId)
        .eq("roundTwoId", input.id)
        .maybeSingle();
      if (!p) throw new TRPCError({ code: "NOT_FOUND" });
      if (p.role === "host") throw new TRPCError({ code: "BAD_REQUEST", message: "The host can't be removed" });
      await ctx.supabase.from("round_two_participants").update({ status: "revoked", inviteTokenHash: null }).eq("id", p.id);
      if (p.userId && liveKitConfig()) await removeParticipant(access.round.livekitRoom, userIdentity(p.userId as string));
      return { ok: true };
    }),

  /** New candidate link (old one stops working). */
  rotateCandidateLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    assertCanManage(access);
    const token = newRoundToken();
    const link = await persistCandidateToken(ctx.supabase, input.id, token);
    return { candidateLink: link };
  }),

  /**
   * Re-send the candidate's join link by email and WhatsApp. Reuses the stored link, so a link the
   * candidate already has keeps working (a new one is minted only if none was stored).
   */
  resendCandidateLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    assertCanManage(access);
    const round = access.round;
    if (round.status !== "scheduled" && round.status !== "live") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Schedule the interview before sending the link" });
    }
    const { data: cand } = await ctx.supabase
      .from("candidates")
      .select("name, email, phone")
      .eq("id", round.candidateId)
      .maybeSingle();
    if (!cand) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });

    const { data: tokenRow, error: tokenErr } = await ctx.supabase
      .from("round_two_interviews")
      .select('"candidateInviteToken"')
      .eq("id", round.id)
      .maybeSingle();
    if (tokenErr && /candidateInviteToken|42703|PGRST204/.test(`${tokenErr.code} ${tokenErr.message}`)) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Apply db migration 49 (round-two share tokens) to resend links." });
    }
    if (tokenErr) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: tokenErr.message });
    const stored = (tokenRow?.candidateInviteToken as string | null | undefined)?.trim();
    const link = stored ? candidateLink(stored) : await persistCandidateToken(ctx.supabase, round.id, newRoundToken());

    const name = (cand.name as string | null)?.trim() || "there";
    let email: MailOutcome = { status: "skipped", error: "No email address" };
    if ((cand.email as string | null)?.trim()) {
      email = await sendRoundTwoEmail(ctx.supabase, round.organizationId, {
        to: cand.email as string,
        toName: name,
        subject: `Your interview link: ${round.title}`,
        lines: [
          `Hi ${name},`,
          "Here is your link to the live video interview again.",
          scheduleLine(round.scheduledAt, round.durationMin),
          "Use a laptop with a camera and microphone, in a quiet place. Open the link a few minutes early to check your devices.",
        ],
        ctaUrl: link,
        ctaLabel: "Join the interview",
      });
    }

    const whatsapp = await sendCandidateWhatsapp(ctx.supabase, round, cand, link);
    return { email, whatsapp };
  }),

  /**
   * Host-visible candidate + partner invite links for the live room / detail page.
   * Reuses stored tokens when present so a previously emailed candidate link stays valid.
   */
  ensureShareLinks: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    assertCanManage(access);
    if (!isOpenRound(access.round.status)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "This interview is closed" });
    }
    let row: RoundShareFields | null = null;
    {
      const full = await ctx.supabase
        .from("round_two_interviews")
        .select('id, "candidateInviteToken", "partnerInviteToken", "partnerInviteTokenHash"')
        .eq("id", input.id)
        .maybeSingle();
      if (full.error && /candidateInviteToken|partnerInviteToken|42703|PGRST204/.test(`${full.error.code} ${full.error.message}`)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Apply db migration 49 (round-two share tokens) to enable invite links in the room.",
        });
      }
      if (full.error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: full.error.message });
      row = full.data as RoundShareFields | null;
    }
    const share = { ...(access.round as RoundShareFields), ...(row ?? {}) };
    let candToken = share.candidateInviteToken?.trim() || "";
    if (!candToken) {
      candToken = newRoundToken();
      await persistCandidateToken(ctx.supabase, input.id, candToken);
    }
    const partnerLink = await ensurePartnerToken(ctx.supabase, share);
    return {
      candidateLink: candidateLink(candToken),
      partnerLink,
    };
  }),

  /** Pre-login view of an interviewer invite (title + which email it's for). */
  inviteInfo: publicProcedure.input(z.object({ token: z.string().min(10).max(200) })).query(async ({ ctx, input }) => {
    const hash = hashRoundToken(input.token);
    const { data: p } = await ctx.supabase
      .from("round_two_participants")
      .select('email, role, status, round:round_two_interviews!inner(id, title, status, "scheduledAt", "durationMin", "organizationId")')
      .eq("inviteTokenHash", hash)
      .maybeSingle();
    if (p && p.status !== "revoked") {
      const round = p.round as unknown as { id: string; title: string; status: string; scheduledAt: string | null; durationMin: number; organizationId: string };
      const { data: org } = await ctx.supabase.from("organizations").select("name").eq("id", round.organizationId).maybeSingle();
      const [user, domain] = (p.email as string).split("@");
      return {
        title: round.title,
        status: round.status,
        scheduledAt: round.scheduledAt,
        durationMin: round.durationMin,
        serverNow: new Date().toISOString(),
        organizationName: (org?.name as string | undefined) ?? "",
        role: p.role as string,
        kind: "email" as const,
        emailHint: `${user.slice(0, 2)}${"•".repeat(Math.max(1, user.length - 2))}@${domain}`,
        signedInEmail: ctx.user?.email ?? null,
      };
    }
    const { data: byPartner } = await ctx.supabase
      .from("round_two_interviews")
      .select('id, title, status, "scheduledAt", "durationMin", "organizationId"')
      .eq("partnerInviteTokenHash", hash)
      .maybeSingle();
    if (!byPartner || !isOpenRound(String(byPartner.status))) return null;
    const { data: org } = await ctx.supabase.from("organizations").select("name").eq("id", byPartner.organizationId).maybeSingle();
    return {
      title: byPartner.title as string,
      status: byPartner.status as string,
      scheduledAt: byPartner.scheduledAt as string | null,
      durationMin: byPartner.durationMin as number,
      serverNow: new Date().toISOString(),
      organizationName: (org?.name as string | undefined) ?? "",
      role: "interviewer",
      kind: "partner" as const,
      emailHint: null as string | null,
      signedInEmail: ctx.user?.email ?? null,
    };
  }),

  /** Join a panel invite as a temporary guest. No email account or Google sign-in is needed. */
  guestJoin: publicProcedure
    .input(z.object({ token: z.string().min(10).max(200), name: z.string().trim().min(1).max(120) }))
    .mutation(async ({ ctx, input }) => {
      const hash = hashRoundToken(input.token);
      const { data: p } = await ctx.supabase
        .from("round_two_participants")
        .select('id, "roundTwoId", "userId", role, status, name, round:round_two_interviews!inner(id, status)')
        .eq("inviteTokenHash", hash)
        .maybeSingle();
      if (p) {
        if (p.status === "revoked") {
          throw new TRPCError({ code: "NOT_FOUND", message: "This invite is no longer valid" });
        }
        const round = p.round as unknown as { id: string; status: string };
        if (!isOpenRound(round.status) || round.status === "draft") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "This interview is no longer open" });
        }

        const userId = (p.userId as string | null) || randomUUID();
        const name = input.name.trim();
        const { error } = await ctx.supabase
          .from("round_two_participants")
          .update({ userId, name, status: p.status === "joined" ? "joined" : "accepted" })
          .eq("id", p.id);
        if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });

        return {
          roundTwoId: p.roundTwoId as string,
          guestSession: await signPanelGuestSession({
            userId,
            roundTwoId: p.roundTwoId as string,
            participantId: p.id as string,
            name,
          }),
        };
      }

      const { data: round } = await ctx.supabase
        .from("round_two_interviews")
        .select("id, status")
        .eq("partnerInviteTokenHash", hash)
        .maybeSingle();
      if (!round || !isOpenRound(String(round.status)) || round.status === "draft") {
        throw new TRPCError({ code: "NOT_FOUND", message: "This invite is no longer valid" });
      }

      const userId = randomUUID();
      const name = input.name.trim();
      const { data: created, error } = await ctx.supabase
        .from("round_two_participants")
        .insert({
          roundTwoId: round.id,
          userId,
          email: `panelist+${userId}@guest.invalid`,
          name,
          role: "interviewer",
          status: "accepted",
        })
        .select("id")
        .single();
      if (error || !created) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error?.message ?? "Could not join interview" });
      }

      return {
        roundTwoId: round.id as string,
        guestSession: await signPanelGuestSession({
          userId,
          roundTwoId: round.id as string,
          participantId: created.id as string,
          name,
        }),
      };
    }),

  /** Bind an interviewer invite to the signed-in account (email must match, unless partner link). */
  acceptInvite: protectedProcedure.input(z.object({ token: z.string().min(10).max(200) })).mutation(async ({ ctx, input }) => {
    const hash = hashRoundToken(input.token);
    const { data: p } = await ctx.supabase
      .from("round_two_participants")
      .select('id, "roundTwoId", email, status, "userId"')
      .eq("inviteTokenHash", hash)
      .maybeSingle();
    if (p && p.status !== "revoked") {
      if ((p.email as string).toLowerCase() !== ctx.user.email.toLowerCase()) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `This invite was sent to a different email address. Sign in with that address, or ask the host to invite ${ctx.user.email}.`,
        });
      }
      if (p.userId && p.userId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Invite already used" });
      await ctx.supabase
        .from("round_two_participants")
        .update({
          userId: ctx.user.id,
          status: p.status === "joined" ? "joined" : "accepted",
          name: await profileName(ctx.supabase, ctx.user.id, ctx.user.email),
        })
        .eq("id", p.id);
      return { roundTwoId: p.roundTwoId as string };
    }

    const { data: round } = await ctx.supabase
      .from("round_two_interviews")
      .select("id, status")
      .eq("partnerInviteTokenHash", hash)
      .maybeSingle();
    if (!round || !isOpenRound(String(round.status))) {
      throw new TRPCError({ code: "NOT_FOUND", message: "This invite is no longer valid" });
    }
    const email = ctx.user.email.toLowerCase();
    const name = await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
    const { data: existing } = await ctx.supabase
      .from("round_two_participants")
      .select("id, role, status")
      .eq("roundTwoId", round.id)
      .ilike("email", email)
      .maybeSingle();
    if (existing?.role === "host") return { roundTwoId: round.id as string };
    if (existing) {
      if (existing.status === "revoked") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Your access to this interview was revoked" });
      }
      await ctx.supabase
        .from("round_two_participants")
        .update({ userId: ctx.user.id, status: existing.status === "joined" ? "joined" : "accepted", name, role: "interviewer" })
        .eq("id", existing.id);
    } else {
      const { error } = await ctx.supabase.from("round_two_participants").insert({
        roundTwoId: round.id,
        userId: ctx.user.id,
        email,
        name,
        role: "interviewer",
        status: "accepted",
      });
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
    }
    return { roundTwoId: round.id as string };
  }),

  /** LiveKit token for a panelist. First panel join flips the round to live. */
  joinToken: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    const r = access.round;
    if (r.status !== "scheduled" && r.status !== "live") {
      throw new TRPCError({ code: "BAD_REQUEST", message: r.status === "draft" ? "Schedule the interview first" : "This interview has ended" });
    }
    const cfg = liveKitConfig();
    if (!cfg) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Live video is not configured on this server" });
    if (access.role === "observer" && r.status !== "live") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "The interview hasn't started yet" });
    }
    await ensureRoom(r.livekitRoom);
    const guestName = typeof ctx.user.user_metadata?.name === "string" ? ctx.user.user_metadata.name.trim() : "";
    const name = access.participant?.name?.trim() || guestName || await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
    const token = await mintRoomToken({
      room: r.livekitRoom,
      identity: userIdentity(ctx.user.id),
      name,
      // Observers watch: camera + mic only, no screen share, no data packets.
      kind: access.role === "observer" ? "observer" : "panel",
      metadata: { role: access.role },
    });
    const now = new Date().toISOString();
    if (r.status === "scheduled") {
      await ctx.supabase.from("round_two_interviews").update({ status: "live", startedAt: now, updatedAt: now }).eq("id", r.id).eq("status", "scheduled");
    }
    if (access.participant) {
      await ctx.supabase
        .from("round_two_participants")
        .update({ status: "joined", joinedAt: access.participant.joinedAt ?? now })
        .eq("id", access.participant.id);
    }
    return { url: cfg.publicUrl, token, identity: userIdentity(ctx.user.id), role: access.role };
  }),

  admitCandidate: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    assertCanManage(access);
    if (access.round.status !== "live") throw new TRPCError({ code: "BAD_REQUEST", message: "Interview is not live" });
    try {
      await admitParticipant(access.round.livekitRoom, candidateIdentity(access.round.id));
    } catch (err) {
      throw new TRPCError({ code: "BAD_REQUEST", message: err instanceof Error ? `Candidate is not in the lobby (${err.message})` : "Candidate is not in the lobby" });
    }
    await ctx.supabase
      .from("round_two_interviews")
      .update({ candidateAdmittedAt: access.round.candidateAdmittedAt ?? new Date().toISOString() })
      .eq("id", input.id);
    return { ok: true };
  }),

  addNote: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        body: z.string().trim().min(1).max(4000),
        visibility: z.enum(["private", "shared"]).default("shared"),
        kind: z.enum(["note", "chat"]).default("note"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      const r = access.round;
      const guestName = typeof ctx.user.user_metadata?.name === "string" ? ctx.user.user_metadata.name.trim() : "";
      const authorName =
        guestName || access.participant?.name?.trim() || (await profileName(ctx.supabase, ctx.user.id, ctx.user.email));
      const offsetMs = r.startedAt ? Math.max(0, Date.now() - new Date(r.startedAt).getTime()) : null;
      const { error } = await ctx.supabase.from("round_two_notes").insert({
        roundTwoId: r.id,
        authorUserId: ctx.user.id,
        authorName,
        body: input.body,
        visibility: input.kind === "chat" ? "shared" : input.visibility,
        kind: input.kind,
        offsetMs,
      });
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      if (input.kind === "chat") {
        const panel = (await listRoomIdentities(r.livekitRoom).catch(() => [])).filter((i) =>
          i.startsWith(USER_IDENTITY_PREFIX),
        );
        if (panel.length > 0) {
          await sendToIdentities(r.livekitRoom, panel, DATA_TOPICS.chat, { roundTwoId: r.id }).catch(() => undefined);
        }
      }
      return { ok: true };
    }),

  /** Manual copilot run; `text` asks the AI something specific. */
  askCopilot: protectedProcedure
    .input(z.object({ id: z.string(), text: z.string().trim().max(2000).optional() }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (access.round.status !== "live" && access.round.status !== "scheduled") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Interview is not active" });
      }
      const guestName = typeof ctx.user.user_metadata?.name === "string" ? ctx.user.user_metadata.name.trim() : "";
      const by =
        guestName || access.participant?.name?.trim() || (await profileName(ctx.supabase, ctx.user.id, ctx.user.email));
      const out = await runCopilot(access.round.id, input.text ? "ask" : "manual", input.text ? { text: input.text, by } : undefined);
      if (!out.ok) {
        throw new TRPCError({ code: out.reason === "busy" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", message: out.message });
      }
      return out.result;
    }),

  /** Refresh the AI's suggested live scores now (suggestions only; scorecards stay human). */
  scoreLive: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    if (access.round.status !== "live") throw new TRPCError({ code: "BAD_REQUEST", message: "Interview is not live" });
    const out = await runLiveScoring(access.round.id, "manual");
    if (!out.ok) throw new TRPCError({ code: out.reason === "busy" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", message: out.message });
    return out.scoring;
  }),

  setCovered: protectedProcedure
    .input(z.object({ id: z.string(), questionId: z.string().max(40), covered: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      const set = new Set(access.round.coveredQuestionIds ?? []);
      if (input.covered) set.add(input.questionId);
      else set.delete(input.questionId);
      await ctx.supabase.from("round_two_interviews").update({ coveredQuestionIds: Array.from(set) }).eq("id", input.id);
      return { ok: true };
    }),

  saveScorecard: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        scores: z.record(z.string().max(80), z.number().int().min(1).max(5)),
        recommendation: z.enum(RECOMMENDATIONS).nullable(),
        comments: z.string().max(6000).default(""),
        overallRating: z.number().int().min(1).max(5).nullable().default(null),
        strengths: z.string().max(3000).default(""),
        concerns: z.string().max(3000).default(""),
        /** Per-criterion interviewer notes; omitted by older clients (keeps what is saved). */
        criterionNotes: z.record(z.string().max(80), z.string().max(CRITERION_NOTE_MAX)).optional(),
        submit: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (access.role === "observer") throw new TRPCError({ code: "FORBIDDEN", message: "Observers don't submit scorecards" });
      if (input.submit && !input.recommendation) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a recommendation before submitting" });
      }
      const { data: existing } = await ctx.supabase
        .from("round_two_scorecards")
        .select('id, "submittedAt"')
        .eq("roundTwoId", input.id)
        .eq("userId", ctx.user.id)
        .maybeSingle();
      const savedAt = new Date().toISOString();
      const row = {
        scores: sanitizeRubricScores(input.scores),
        ...(input.criterionNotes !== undefined ? { criterionNotes: sanitizeCriterionNotes(input.criterionNotes) } : {}),
        recommendation: input.recommendation,
        comments: input.comments,
        overallRating: input.overallRating,
        strengths: input.strengths,
        concerns: input.concerns,
        userName: await profileName(ctx.supabase, ctx.user.id, ctx.user.email),
        submittedAt: input.submit ? savedAt : (existing?.submittedAt ?? null),
        updatedAt: savedAt,
      };
      const { error } = existing
        ? await ctx.supabase.from("round_two_scorecards").update(row).eq("id", existing.id)
        : await ctx.supabase.from("round_two_scorecards").insert({ ...row, roundTwoId: input.id, userId: ctx.user.id });
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      // A late scorecard should be reflected in an already generated report.
      if (input.submit && access.round.reportStatus === "ready") {
        await ctx.supabase.from("round_two_interviews").update({ reportStatus: "pending", reportAttempts: 0 }).eq("id", input.id);
        void runRoundTwoReport(input.id);
      }
      return { ok: true, savedAt, submittedAt: row.submittedAt };
    }),

  /** Open boards + latest snapshots (late join, and the panel's backup poll while a board is open). */
  board: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    return loadBoardReplay(access.round.id, access.round.boardState);
  }),

  /** Host / interviewers give a task: the editor or whiteboard opens on the candidate's screen. Observers can't. */
  giveTask: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        task: z.object({
          id: z.string().max(60).optional(),
          kind: z.enum(["coding", "whiteboard"]).default("coding"),
          source: z.enum(["bank", "typed", "ai"]),
          title: z.string().max(200).optional(),
          prompt: z.string().trim().min(1).max(4000),
          language: z.string().max(32).default("javascript"),
          starter: z.string().max(20_000).nullable().optional(),
        }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't give tasks" });
      if (access.round.status !== "live" || !access.round.candidateAdmittedAt) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "The candidate isn't in the room yet" });
      }
      const task = normalizeTask({ ...input.task, id: undefined });
      if (!task) throw new TRPCError({ code: "BAD_REQUEST", message: "Write the task first" });
      try {
        return await giveTask(access.round.id, access.round.livekitRoom, access.round.boardState, task);
      } catch (err) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: err instanceof Error ? err.message : "Could not send the task" });
      }
    }),

  /** End the open task for everyone. */
  endTask: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't end tasks" });
    if (access.round.status !== "live") throw new TRPCError({ code: "BAD_REQUEST", message: "Interview is not live" });
    try {
      return await endTask(access.round.id, access.round.livekitRoom, access.round.boardState);
    } catch (err) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: err instanceof Error ? err.message : "Could not end the task" });
    }
  }),

  /** Every task with the candidate's answer (panel history, round page). */
  tasks: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    return listTasksWithAnswers(access.round.id);
  }),

  /** CODING questions from the org's question bank, ready to use as a live task. */
  codingTasks: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't pick coding tasks" });
    try {
      return await listBankCodingTasks(access.round.organizationId);
    } catch (err) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: err instanceof Error ? err.message : "Could not load the question bank" });
    }
  }),

  /** Questions the panel saved for later in this interview, oldest first. */
  savedTasks: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't see saved questions" });
    const { data, error } = await ctx.supabase
      .from("round_two_saved_tasks")
      .select("id, task")
      .eq("roundTwoId", access.round.id)
      .order("createdAt", { ascending: true })
      .limit(50);
    if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
    return (data ?? []).flatMap((row) => {
      const task = normalizeTask(row.task);
      return task ? [{ savedId: row.id as string, task }] : [];
    });
  }),

  saveTask: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        task: z.object({
          kind: z.enum(["coding", "whiteboard"]).default("coding"),
          source: z.enum(["bank", "typed", "ai"]),
          title: z.string().max(200).optional(),
          prompt: z.string().min(1).max(TASK_PROMPT_MAX),
          language: z.string().max(32).optional(),
          starter: z.string().max(TASK_STARTER_MAX).nullish(),
        }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't save questions" });
      const task = normalizeTask(input.task);
      if (!task) throw new TRPCError({ code: "BAD_REQUEST", message: "Write the question first" });
      const { error } = await ctx.supabase
        .from("round_two_saved_tasks")
        .insert({ roundTwoId: access.round.id, task, createdBy: ctx.user.id });
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true };
    }),

  removeSavedTask: protectedProcedure
    .input(z.object({ id: z.string(), savedId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't remove saved questions" });
      const { error } = await ctx.supabase
        .from("round_two_saved_tasks")
        .delete()
        .eq("id", input.savedId)
        .eq("roundTwoId", access.round.id);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true };
    }),

  /** AI-written coding task (org question-generation routing). Not shown to the candidate until the panel uses it. */
  generateCodingTask: protectedProcedure
    .input(z.object({ id: z.string(), hint: z.string().max(600).default(""), language: z.string().max(32).default("python") }))
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't generate coding tasks" });
      const r = access.round;
      const { data: saved } = await ctx.supabase.from("round_two_saved_tasks").select("task").eq("roundTwoId", r.id).limit(20);
      let out: Awaited<ReturnType<typeof generateCodingTask>>;
      try {
        out = await generateCodingTask({
          organizationId: r.organizationId,
          round1: (r.round1Context ?? {}) as Round1Context,
          hint: input.hint,
          language: input.language,
          avoid: (saved ?? []).flatMap((row) => normalizeTask(row.task)?.title ?? []),
        });
      } catch (err) {
        log.warn("coding task generation failed", r.id, err instanceof Error ? err.message : err);
        throw new TRPCError({ code: "BAD_REQUEST", message: `The AI could not write a task: ${describeCodingTaskError(err)}` });
      }
      if (out.tokens) {
        await ctx.supabase
          .from("round_two_interviews")
          .update({ aiTokensUsed: (r.aiTokensUsed ?? 0) + out.tokens })
          .eq("id", r.id);
      }
      if (!out.task) throw new TRPCError({ code: "BAD_REQUEST", message: "The AI returned an empty task. Try again." });
      return out.task;
    }),

  /** Ask the candidate to share their screen (a prompt on their side; sharing stays optional). */
  askToShare: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    if (!canControlBoards(access.role)) throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't ask the candidate to share" });
    if (access.round.status !== "live" || !access.round.candidateAdmittedAt) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "The candidate isn't in the room yet" });
    }
    const by = await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
    await askCandidateToShare(access.round.id, access.round.livekitRoom, by);
    return { ok: true };
  }),

  /** End for everyone: closes the room and queues the async report. */
  end: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        /** The panel's last live copy of the boards, saved before the report runs. */
        boards: z.object({ coding: z.string().nullable().optional(), whiteboard: z.string().nullable().optional() }).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      const r = access.round;
      if (r.status !== "live" && r.status !== "scheduled") throw new TRPCError({ code: "BAD_REQUEST", message: "Interview is not running" });
      const now = new Date().toISOString();
      const wasLive = r.status === "live";
      if (wasLive && input.boards) {
        for (const kind of ["coding", "whiteboard"] as const) {
          const check = checkSnapshot(kind, input.boards[kind]);
          if (check.ok) await saveBoardSnapshot(r.id, null, r.boardState, kind, check.data, { announce: false });
        }
      }
      await ctx.supabase
        .from("round_two_interviews")
        .update({
          status: wasLive ? "ended" : "no_show",
          endedAt: now,
          reportStatus: wasLive ? "pending" : "none",
          reportAttempts: 0,
          updatedAt: now,
        })
        .eq("id", r.id);
      if (liveKitConfig()) await closeRoom(r.livekitRoom);
      // Brief delay so the candidate tab can flush its last cand/panel parts before
      // prepareRoundTwoMedia starts waiting / listing keys (avoids empty transcript).
      if (wasLive) setTimeout(() => void runRoundTwoReport(r.id), 3_000);
      return { ok: true };
    }),

  cancel: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    assertCanManage(access);
    if (!isOpenRound(access.round.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "Interview already closed" });
    await ctx.supabase.from("round_two_interviews").update({ status: "cancelled", updatedAt: new Date().toISOString() }).eq("id", input.id);
    if (liveKitConfig()) await closeRoom(access.round.livekitRoom);
    return { ok: true };
  }),

  /**
   * Reschedule Round 2 (managers only). A round that has not started (draft/scheduled, incl. expired)
   * gets a new time and a new candidate link on the same round. A round that is over (ended, auto-closed,
   * cancelled, no-show, report failed) stays as history and a fresh attempt is created for the same
   * candidate and interview with the same plan, panel and duration, a new room and a new link.
   */
  reschedule: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        scheduledAt: z.string().datetime(),
        title: z.string().trim().min(1).max(200).optional(),
        durationMin: z.number().int().min(10).max(240).optional(),
        /** Panel for the new time. Omit to keep the previous panel. */
        interviewers: z.array(panelPersonSchema).max(15).optional(),
        note: z.string().trim().max(500).optional(),
        emailCandidate: z.boolean().default(true),
        notifyPanel: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      const old = access.round;
      const mode = rescheduleMode(old.status);
      if (!mode) throw new TRPCError({ code: "BAD_REQUEST", message: "End the live interview first, then reschedule." });
      if (Date.parse(input.scheduledAt) < Date.now() - 5 * 60_000) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a time in the future." });
      }
      const rescheduled = { note: input.note?.trim() || null };
      const title = input.title ?? old.title;
      const durationMin = input.durationMin ?? old.durationMin;

      const { data: panel } = await ctx.supabase
        .from("round_two_participants")
        .select("id, email, role, status, phone")
        .eq("roundTwoId", old.id)
        .neq("status", "revoked");
      const previousPanel = (panel ?? [])
        .filter((p) => p.role !== "host" && (p.email as string).toLowerCase() !== ctx.user.email.toLowerCase())
        .map((p) => ({ email: (p.email as string).toLowerCase(), role: (p.role === "observer" ? "observer" : "interviewer") as "interviewer" | "observer", id: p.id as string, phone: (p.phone as string | null) ?? undefined }));
      const interviewers: PanelPerson[] = input.interviewers ?? previousPanel;

      if (mode === "in_place") {
        // Same round, new time and link. People already on the panel keep access and are told the new time.
        const wanted = new Set(interviewers.map((p) => p.email.toLowerCase()));
        for (const gone of previousPanel.filter((p) => !wanted.has(p.email))) {
          await ctx.supabase
            .from("round_two_participants")
            .update({ status: "revoked", inviteTokenHash: null })
            .eq("roundTwoId", old.id)
            .ilike("email", gone.email)
            .neq("role", "host");
        }
        const known = new Set(previousPanel.map((p) => p.email));
        const fresh = interviewers.filter((p) => !known.has(p.email.toLowerCase()));
        const result = await scheduleRound(ctx, old, {
          title,
          scheduledAt: input.scheduledAt,
          durationMin,
          interviewers: fresh,
          emailCandidate: input.emailCandidate,
          panelIsNew: true,
          rescheduled,
        });
        const hostName = await profileName(ctx.supabase, ctx.user.id, ctx.user.email);
        const updatedRound: RoundRow = { ...old, title, durationMin, scheduledAt: input.scheduledAt };
        // Not telling the panel: leave their links as they are.
        for (const p of input.notifyPanel ? previousPanel : []) {
          const kept = interviewers.find((i) => i.email.toLowerCase() === p.email);
          if (!kept) continue;
          result.invites.push(await resendToPanelist(ctx.supabase, updatedRound, hostName, p.id, kept.phone, rescheduled));
        }
        return { roundTwoId: old.id, mode, ...result };
      }

      // New attempt. Guard against double clicks and a second open attempt for the same candidate.
      const { data: open } = await ctx.supabase
        .from("round_two_interviews")
        .select("id, status")
        .eq("candidateId", old.candidateId)
        .in("status", ["scheduled", "live"])
        .limit(1);
      if (open && open.length > 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This candidate already has an upcoming or live Round 2. Reschedule that one instead.",
        });
      }
      const id = crypto.randomUUID();
      const candToken = newRoundToken();
      const partnerToken = newRoundToken();
      let row: Record<string, unknown> = {
        id,
        organizationId: old.organizationId,
        projectId: old.projectId,
        candidateId: old.candidateId,
        sourceSessionId: old.sourceSessionId,
        hostUserId: ctx.user.id,
        title,
        durationMin,
        status: "draft",
        livekitRoom: `r2-${id}`,
        candidateTokenHash: hashRoundToken(candToken),
        candidateInviteToken: candToken,
        partnerInviteToken: partnerToken,
        partnerInviteTokenHash: hashRoundToken(partnerToken),
        questionPlan: normalizePlan(old.questionPlan),
        round1Context: old.round1Context ?? {},
        rescheduledFromId: old.id,
        rescheduleNote: rescheduled.note,
      };
      // Tolerate a database that has not had migrations 49 / 55 yet: drop the columns it lacks.
      const optional = [["rescheduledFromId", "rescheduleNote"], ["candidateInviteToken", "partnerInviteToken", "partnerInviteTokenHash"]];
      let { error } = await ctx.supabase.from("round_two_interviews").insert(row);
      for (const group of optional) {
        if (!error || !new RegExp(`${group.join("|")}|42703|PGRST204`).test(`${error.code} ${error.message}`)) continue;
        row = Object.fromEntries(Object.entries(row).filter(([k]) => !group.includes(k)));
        ({ error } = await ctx.supabase.from("round_two_interviews").insert(row));
      }
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      // The next-round entry follows the newest attempt.
      await ctx.supabase.from("candidate_rounds").update({ roundTwoId: id, updatedAt: new Date().toISOString() }).eq("roundTwoId", old.id);
      const hostEmail = ctx.user.email.toLowerCase();
      await ctx.supabase.from("round_two_participants").insert({
        roundTwoId: id,
        userId: ctx.user.id,
        email: hostEmail,
        name: await profileName(ctx.supabase, ctx.user.id, hostEmail),
        role: "host",
        status: "accepted",
      });
      const { data: created } = await ctx.supabase.from("round_two_interviews").select("*").eq("id", id).single();
      const result = await scheduleRound(ctx, created as RoundRow, {
        title,
        scheduledAt: input.scheduledAt,
        durationMin,
        interviewers,
        emailCandidate: input.emailCandidate,
        notifyPanel: input.notifyPanel,
        rescheduled,
      });
      return { roundTwoId: id, mode, ...result };
    }),

  /** Manager/interviewer overrides of AI rubric marks on a ready report (cleared by Re-analyse). */
  saveAiRubricOverrides: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        overrides: z.record(z.string().max(80), z.number().int().min(1).max(5)),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      if (access.role === "observer") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Observers can't change AI marks" });
      }
      if (access.round.status !== "ended" || access.round.reportStatus !== "ready") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Report isn't ready to edit yet" });
      }
      const report = (access.round.report ?? null) as Record<string, unknown> | null;
      if (!report) throw new TRPCError({ code: "BAD_REQUEST", message: "No report to update" });
      const next = { ...report, aiRubricOverrides: sanitizeRubricScores(input.overrides) };
      const { error } = await ctx.supabase.from("round_two_interviews").update({ report: next }).eq("id", input.id);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true };
    }),

  retryReport: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
    assertCanManage(access);
    if (access.round.status !== "ended") throw new TRPCError({ code: "BAD_REQUEST", message: "Interview hasn't ended" });
    await ctx.supabase.from("round_two_interviews").update({ reportStatus: "pending", reportAttempts: 0 }).eq("id", input.id);
    void runRoundTwoReport(input.id);
    return { ok: true };
  }),

  /** Save human-corrected Actual Q&A records and optionally regenerate scores from them. */
  updateActualQuestions: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        regenerate: z.boolean().default(true),
        questions: z
          .array(
            z.object({
              id: z.string().optional(),
              question: z.string().trim().min(1).max(2000),
              askedBy: z.string().trim().max(120).optional(),
              questionType: z.enum(["technical", "hr", "behavioral", "follow_up"]).optional(),
              source: z.enum(["generated", "unplanned"]).optional(),
              linkedPlanId: z.string().nullable().optional(),
              candidateAnswer: z.string().max(10000).optional(),
              answerSummary: z.string().max(5000).optional(),
              answerStatus: z.enum(["answered", "partial", "unanswered"]).optional(),
              confidence: z.enum(["high", "medium", "low"]).optional(),
              speakerUncertain: z.boolean().optional(),
              excluded: z.boolean().optional(),
              score: z.number().min(0).max(10).optional(),
              evidence: z.string().max(2000).optional(),
              highlights: z.array(z.string()).max(3).optional(),
              improvements: z.array(z.string()).max(3).optional(),
            }),
          )
          .max(40),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const access = await loadRoundAccess(ctx.supabase, input.id, ctx.user.id);
      assertCanManage(access);
      if (access.round.status !== "ended") throw new TRPCError({ code: "BAD_REQUEST", message: "Interview hasn't ended" });
      const currentReport = (access.round.report ?? {}) as Record<string, unknown>;
      const plan = normalizePlan(access.round.questionPlan);
      const normalized = normalizeActualQuestions(input.questions, plan);
      const plannedQuestionTracking = computePlannedTracking(plan, normalized);
      const qaOverview = computeQaOverview(normalized, plannedQuestionTracking);
      const nextReport = {
        ...currentReport,
        questions: normalized,
        plannedQuestionTracking,
        qaOverview,
      };
      await ctx.supabase
        .from("round_two_interviews")
        .update({
          report: nextReport,
          ...(input.regenerate ? { reportStatus: "pending", reportAttempts: 0 } : {}),
          updatedAt: new Date().toISOString(),
        })
        .eq("id", input.id);
      if (input.regenerate) {
        void runRoundTwoReport(input.id, { preserveQa: true });
      }
      return { ok: true, qaOverview };
    }),
});
