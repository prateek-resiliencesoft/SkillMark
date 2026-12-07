import { expireIfStale, expireNestedSession, isRevokedInviteToken } from "@/lib/session-link-server";
import { listPageInput, paginateRows } from "@/lib/list-paging";
import { hasLiveSession } from "@/lib/live-poll";
import {
  ALL_SESSIONS_SORT_KEYS,
  ALL_SESSIONS_STATUS_FILTERS,
  filterAndSortAllSessions,
  toCandidateRow,
  toWalkInRow,
  type UnifiedRow as AllSessionsRow,
} from "@/lib/session-lists/all-sessions";
import {
  INTERVIEW_SESSIONS_SORT_KEYS,
  filterAndSortInterviewSessions,
  toInterviewCandidateRow,
  toInterviewWalkInRow,
  type CandidateRow as InterviewCandidateRow,
  type UnifiedRow as InterviewSessionsRow,
} from "@/lib/session-lists/interview-sessions";
import { loadRoundMeta, scanCandidateAndWalkInRows } from "../session-list-scan";
import { verifyBatchAccess, verifyProjectAccess } from "../batch-access";
import { duplicateMessage, duplicatesWithinUpload } from "@/lib/candidate-duplicates";
import { assertNotDuplicateCandidate, canOverrideDuplicates, findCandidateDuplicates } from "../candidate-duplicates";
import { assertCan, hasPermission } from "../permissions";
import { recordPreflightEvent } from "@/lib/preflight-server";
import { issueNewInviteLink } from "../new-invite-link";
import { nanoid } from "@/lib/id";
import {
  CANDIDATE_LIST_ALL_WITH_SESSION,
  CANDIDATE_LIST_WITH_SESSION,
  WALKIN_SESSION_LIST,
  WALKIN_SESSION_LIST_ALL,
} from "@/lib/session-list-select";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { pathBelongsToOrganization } from "@/lib/tenant-storage";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { listPreflightEventsWithStatus } from "@/lib/preflight-server";
import { countAnsweredQuestions, effectiveDurationSeconds, lastMessageAt, type ActivityMessage } from "@/lib/session-activity";
import { resolveSessionSignedUrl } from "./analysis";
import {
    filterAccessibleProjectIds,
    getEffectiveProjectRole, getOrgMembership, hasProjectAccess, protectedProcedure, publicProcedure, router, type MemberRole
} from "../trpc";
import { normalizeSkills, tailorCandidates } from "../candidate-tailoring";
import { inviteLink } from "../batch-access";
import {
  buildInviteMessageViews,
  inviteVarsFromParts,
} from "@/lib/messaging/invite-messages";
import { loadDeliveryConfig, sendCandidateInvite, type InviteDeliveryResult } from "../invite-delivery";
import { FILES_BUCKET, signApplicationCv } from "../integrations/applications";
import { feedbackForSession } from "../candidate-feedback";
import { issueSessionCapabilityCookie } from "@/lib/session-capability";
import { EXPIRED_INVITE_MESSAGE, inviteLinkExpired, inviteSessionAction } from "@/lib/session-link";
import {
  projectCandidateForInvite,
  projectInterviewForCandidate,
  projectInviteSessionForCandidate,
} from "@/lib/session-redact";

const sendViaSchema = z.object({ email: z.boolean(), whatsapp: z.boolean() });
export type { InviteDeliveryResult };

const candidateFields = z.object({
  name: z.string().min(1),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  gender: z.string().optional(),
  birthday: z.string().optional(),
  notes: z.string().optional(),
  education: z.string().optional(),
  school: z.string().optional(),
  major: z.string().optional(),
  graduationYear: z.number().int().optional(),
  workExperience: z.string().optional(),
  skills: z.array(z.string()).max(50).optional(),
  tailorInterview: z.boolean().optional(),
});

/* ------------------------------------------------------------------ */
/*  Helper: verify interview access via org membership                 */
/* ------------------------------------------------------------------ */

async function verifyInterviewAccess(
  supabase: Parameters<typeof getOrgMembership>[0],
  interviewId: string,
  userId: string,
): Promise<{ role: MemberRole; interviewUserId: string; organizationId: string }> {
  const { data: interview } = await supabase
    .from("interviews")
    .select("userId, projectId, project:projects!inner(organizationId)")
    .eq("id", interviewId)
    .single();

  if (!interview) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Interview not found" });
  }

  const project = interview.project as unknown as {
    organizationId: string;
  };

  const membership = await getOrgMembership(
    supabase,
    project.organizationId,
    userId,
  );
  if (!membership) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this organization" });
  }

  const projAccess = await hasProjectAccess(supabase, interview.projectId, userId);
  if (!projAccess) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to this project" });
  }

  const effectiveRole = await getEffectiveProjectRole(
    supabase,
    interview.projectId,
    userId,
    membership.role,
  );

  return { role: effectiveRole, interviewUserId: interview.userId, organizationId: project.organizationId };
}

const EMPTY_ALL_SESSIONS = {
  rows: [] as AllSessionsRow[],
  total: 0,
  page: 0,
  pageSize: 0,
  pageCount: 1,
  truncated: false,
  scopeTotal: 0,
  hasLive: false,
  interviewMap: {} as Record<string, string>,
};

export const candidateRouter = router({
  create: protectedProcedure
    .input(
      z
        .object({ interviewId: z.string(), sendVia: sendViaSchema.optional(), allowDuplicate: z.boolean().optional() })
        .merge(candidateFields),
    )
    .mutation(async ({ ctx, input }) => {
      const { interviewId, sendVia, allowDuplicate, ...fields } = input;

      const { role, organizationId } = await verifyInterviewAccess(
        ctx.supabase,
        interviewId,
        ctx.user.id,
      );
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);
      // Same email/phone already in this org: refuse (Owner/Admin may add anyway).
      if (!(allowDuplicate && canOverrideDuplicates(role))) {
        await assertNotDuplicateCandidate(ctx.supabase, organizationId, fields, { interviewId });
      }

      const inviteToken = nanoid(12);
      if (fields.email === "") fields.email = undefined;

      const { data: candidate, error } = await ctx.supabase
        .from("candidates")
        .insert({
          interviewId,
          ...fields,
          email: fields.email || null,
          skills: normalizeSkills(fields.skills),
          tailorInterview: fields.tailorInterview ?? true,
          inviteToken,
        })
        .select("*")
        .single();

      if (error) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      }

      // Tailor questions to resume skills (never fails creation; AI fallback built in).
      await tailorCandidates(ctx.supabase, organizationId, interviewId, [candidate]);

      // Delivery failures never fail session creation.
      const delivery = sendVia
        ? await sendCandidateInvite(ctx.supabase, organizationId, candidate.id, sendVia)
        : {};

      return { ...candidate, delivery };
    }),

  /** Full details for the Sessions side panel. */
  getById: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("*, session:sessions!candidates_sessionId_fkey(*), interview:interviews(id, title, timeLimitMinutes, language)")
        .eq("id", input.id)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      const { organizationId, role: viewRole } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "sessions.view", viewRole);
      const withSession = await expireNestedSession(c);
      const { events: preflightEvents, available: preflightAvailable } =
        await listPreflightEventsWithStatus(c.id);
      const activity = await loadSessionActivity(
        withSession.session as Record<string, unknown> | null,
        c.interviewId as string,
      );

      const cfg = await loadDeliveryConfig(ctx.supabase, organizationId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const iv = withSession.interview as any;
      const title = ((iv?.title as string | undefined) ?? "Interview").split(" · ")[0];
      const token = withSession.inviteToken as string | null;
      const vars = inviteVarsFromParts({
        name: withSession.name as string,
        interviewTitle: title,
        organization: cfg.organizationName,
        link: token ? inviteLink(token) : "",
        duration: iv?.timeLimitMinutes ? `${iv.timeLimitMinutes} minutes` : "",
        batchName: title,
        scheduledAt: (withSession.scheduledAt as string | null) ?? null,
        expiresAt: (withSession.expiresAt as string | null) ?? null,
      });
      const inviteMessageViews = buildInviteMessageViews({
        inviteMessages: withSession.inviteMessages,
        templates: cfg.templates,
        vars,
        email: (withSession.email as string | null) ?? null,
        phone: (withSession.phone as string | null) ?? null,
        emailStatus: (withSession.emailStatus as string | null) ?? null,
        emailSentAt: (withSession.emailSentAt as string | null) ?? null,
        emailProvider: (withSession.emailProvider as string | null) ?? null,
        whatsappStatus: (withSession.whatsappStatus as string | null) ?? null,
        whatsappSentAt: (withSession.whatsappSentAt as string | null) ?? null,
        whatsappProvider: (withSession.whatsappProvider as string | null) ?? null,
        whatsappTemplateName: cfg.resilio?.templateName ?? null,
      });

      return {
        ...withSession,
        preflightEvents,
        preflightAvailable,
        activity,
        inviteMessageViews,
      };
    }),

  /**
   * Signed CV / resume for a candidate — form application file, batch-uploaded
   * cvPath, or parsed resumeMarkdown when no binary exists.
   */
  /** The candidate's thank-you-screen feedback, for people with access to the interview. */
  feedback: protectedProcedure
    .input(z.object({ candidateId: z.string() }))
    .query(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("id, interviewId, sessionId")
        .eq("id", input.candidateId)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const { organizationId } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);
      if (!c.sessionId || !organizationId) return null;
      return feedbackForSession(ctx.supabase, c.sessionId as string, organizationId as string);
    }),

  resumeAccess: protectedProcedure
    .input(z.object({ candidateId: z.string() }))
    .query(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("id, interviewId, profile, name")
        .eq("id", input.candidateId)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const { organizationId } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);

      const { data: appRows } = await ctx.supabase
        .from("applications")
        .select("files")
        .eq("candidateId", input.candidateId)
        .order("createdAt", { ascending: false })
        .limit(1);
      const app = Array.isArray(appRows) ? appRows[0] : appRows;
      if (app?.files) {
        const signed = await signApplicationCv(
          app.files as Record<string, { name: string; size: number; type: string; path: string }[]>,
          organizationId,
        );
        if (signed) return { ...signed, markdown: null as string | null };
      }

      const profile = (c.profile ?? null) as {
        cvPath?: string;
        cvType?: string;
        fileName?: string;
        resumeMarkdown?: string;
      } | null;

      if (profile?.cvPath && pathBelongsToOrganization(profile.cvPath, organizationId)) {
        const { data, error } = await supabaseAdmin.storage
          .from(FILES_BUCKET)
          .createSignedUrl(profile.cvPath, 3600);
        if (!error && data?.signedUrl) {
          return {
            name: profile.fileName || "resume",
            url: data.signedUrl,
            type: profile.cvType || "application/octet-stream",
            markdown: null as string | null,
          };
        }
      }

      if (profile?.resumeMarkdown?.trim()) {
        return {
          name: profile.fileName || `${c.name || "candidate"}-resume.md`,
          url: null as string | null,
          type: "text/markdown",
          markdown: profile.resumeMarkdown,
        };
      }

      throw new TRPCError({ code: "NOT_FOUND", message: "No resume on file for this candidate" });
    }),

  /** Which invite channels the interview's org has configured (no secrets returned). */
  deliveryOptions: protectedProcedure
    .input(z.object({ interviewId: z.string() }))
    .query(async ({ ctx, input }) => {
      const { organizationId } = await verifyInterviewAccess(ctx.supabase, input.interviewId, ctx.user.id);
      const cfg = await loadDeliveryConfig(ctx.supabase, organizationId);
      return { email: !!cfg.resend || !!cfg.brevo, whatsapp: !!cfg.resilio };
    }),

  /** Re-send the invite link of an existing session. */
  resendInvite: protectedProcedure
    .input(z.object({ candidateId: z.string(), channels: sendViaSchema }))
    .mutation(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("id, interviewId")
        .eq("id", input.candidateId)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      const { role, organizationId } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);
      return sendCandidateInvite(ctx.supabase, organizationId, c.id, input.channels);
    }),

  /**
   * Invalidate the current invite token, detach the abandoned/expired session
   * (kept for audit), and issue a fresh link the candidate can start again.
   */
  sendNewLink: protectedProcedure
    .input(z.object({ candidateId: z.string(), channels: sendViaSchema.optional() }))
    .mutation(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("*, session:sessions!candidates_sessionId_fkey(*)")
        .eq("id", input.candidateId)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      const { role, organizationId } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);

      return issueNewInviteLink(ctx.supabase, c, organizationId, input.channels);
    }),

  /**
   * Manually send the "you left your interview" WhatsApp follow-up to a candidate whose
   * session was abandoned and who has not received it (automatic send was skipped or failed).
   * Returns the outcome; a skip / failure carries a human-readable reason.
   */
  sendLeftFollowup: protectedProcedure
    .input(z.object({ candidateId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("id, interviewId, sessionId")
        .eq("id", input.candidateId)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const { role, organizationId } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);
      if (!c.sessionId) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This candidate has no interview session to follow up on." });
      }
      const { sendLeftInterviewFollowup } = await import("../left-interview-followup");
      return sendLeftInterviewFollowup(String(c.sessionId), { manual: true });
    }),

  /**
   * Move a candidate's invite-link deadline to a new future time. This is how a recruiter revives
   * an expired link: the token is unchanged, so a message already sent keeps working again.
   */
  extendExpiry: protectedProcedure
    .input(z.object({ candidateId: z.string(), expiresAt: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const next = new Date(input.expiresAt);
      if (Number.isNaN(next.getTime())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a valid expiry date and time." });
      }
      if (next.getTime() <= Date.now()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "The new expiry must be in the future." });
      }
      const { data: c } = await ctx.supabase
        .from("candidates")
        .select("id, interviewId")
        .eq("id", input.candidateId)
        .single();
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const { role, organizationId } = await verifyInterviewAccess(ctx.supabase, c.interviewId, ctx.user.id);
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);
      const expiresAt = next.toISOString();
      const { error } = await ctx.supabase
        .from("candidates")
        .update({ expiresAt, updatedAt: new Date().toISOString() })
        .eq("id", input.candidateId);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true as const, expiresAt };
    }),

  bulkCreate: protectedProcedure
    .input(
      z.object({
        interviewId: z.string(),
        candidates: z.array(candidateFields).min(1).max(500),
        sendVia: sendViaSchema.optional(),
        allowDuplicate: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { interviewId, sendVia } = input;

      const { role, organizationId } = await verifyInterviewAccess(
        ctx.supabase,
        interviewId,
        ctx.user.id,
      );
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);

      // Skip people already in the org (or repeated in this file); Owner/Admin may add anyway.
      const duplicates: { index: number; name: string; email: string | null; message: string }[] = [];
      let candidates = input.candidates;
      if (!(input.allowDuplicate && canOverrideDuplicates(role))) {
        const within = duplicatesWithinUpload(input.candidates);
        const matches = await findCandidateDuplicates(ctx.supabase, organizationId, input.candidates, { interviewId });
        candidates = input.candidates.filter((c, index) => {
          const prev = within.get(index);
          const match = matches[index];
          if (prev === undefined && !match) return true;
          duplicates.push({
            index,
            name: c.name,
            email: c.email || null,
            message: match
              ? duplicateMessage(match)
              : `Duplicate: ${c.name} repeats row ${prev! + 1} (${input.candidates[prev!].name}) in this upload.`,
          });
          return false;
        });
      }

      const seen = new Set<string>();
      const deduped = candidates.filter((c) => {
        const email = c.email?.trim().toLowerCase();
        if (!email) return true;
        if (seen.has(email)) return false;
        seen.add(email);
        return true;
      });

      const rows = deduped.map((c) => ({
        interviewId,
        ...c,
        email: c.email?.trim().toLowerCase() || null,
        skills: normalizeSkills(c.skills),
        tailorInterview: c.tailorInterview ?? true,
        inviteToken: nanoid(12),
      }));

      if (rows.length === 0) {
        return { created: 0, total: deduped.length, duplicates };
      }

      const { data, error } = await ctx.supabase
        .from("candidates")
        .insert(rows)
        .select("*");

      if (error) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      }

      await tailorCandidates(ctx.supabase, organizationId, interviewId, data ?? []);

      // Optional invite delivery — failures never block the import.
      const delivery = { email: { sent: 0, failed: 0 }, whatsapp: { sent: 0, failed: 0 }, errors: [] as string[] };
      if (sendVia && (sendVia.email || sendVia.whatsapp)) {
        for (const c of data ?? []) {
          const r = await sendCandidateInvite(ctx.supabase, organizationId, c.id, {
            email: sendVia.email && !!c.email,
            whatsapp: sendVia.whatsapp && !!c.phone,
          });
          for (const ch of ["email", "whatsapp"] as const) {
            const x = r[ch];
            if (!x) continue;
            if (x.status === "sent") delivery[ch].sent++;
            else {
              delivery[ch].failed++;
              if (x.error && delivery.errors.length < 5) delivery.errors.push(`${c.name} (${ch}): ${x.error}`);
            }
          }
        }
      }

      return { created: data?.length ?? 0, total: deduped.length, delivery, duplicates };
    }),

  /** Pre-save check for the add/import screens: which contacts already exist in the org. */
  checkDuplicates: protectedProcedure
    .input(
      z.object({
        interviewId: z.string().optional(),
        batchId: z.string().optional(),
        /** New batch not created yet: check against the project's org. */
        projectId: z.string().optional(),
        contacts: z.array(z.object({ email: z.string().nullish(), phone: z.string().nullish() })).max(500),
      }),
    )
    .query(async ({ ctx, input }) => {
      let organizationId: string;
      if (input.batchId) {
        const access = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id);
        await assertCan(ctx.supabase, access.organizationId, ctx.user.id, "batches.manage", access.role);
        organizationId = access.organizationId;
      } else if (input.interviewId) {
        const access = await verifyInterviewAccess(ctx.supabase, input.interviewId, ctx.user.id);
        await assertCan(ctx.supabase, access.organizationId, ctx.user.id, "candidates.manage", access.role);
        organizationId = access.organizationId;
      } else if (input.projectId) {
        const access = await verifyProjectAccess(ctx.supabase, input.projectId, ctx.user.id);
        await assertCan(ctx.supabase, access.organizationId, ctx.user.id, "batches.manage", access.role);
        organizationId = access.organizationId;
      } else {
        throw new TRPCError({ code: "BAD_REQUEST", message: "interviewId, batchId or projectId is required" });
      }
      const matches = await findCandidateDuplicates(ctx.supabase, organizationId, input.contacts, {
        interviewId: input.interviewId,
        batchId: input.batchId,
      });
      const within = duplicatesWithinUpload(input.contacts);
      return input.contacts.map((_, index) => {
        const m = matches[index];
        const prev = within.get(index);
        if (m) return { index, duplicate: true as const, sameList: m.sameList, message: duplicateMessage(m), match: m };
        if (prev !== undefined) {
          return { index, duplicate: true as const, sameList: true, message: `Duplicate of row ${prev + 1} in this upload.`, match: null };
        }
        return { index, duplicate: false as const, sameList: false, message: null, match: null };
      });
    }),

  list: protectedProcedure
    .input(
      z.object({
        interviewId: z.string(),
        ...listPageInput,
        status: z.string().max(40).default("ALL"),
        decision: z.string().max(40).default("ALL"),
        since: z.string().datetime({ offset: true }).nullish(),
        sortKey: z.enum(INTERVIEW_SESSIONS_SORT_KEYS).nullish().default("created"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const access = await verifyInterviewAccess(ctx.supabase, input.interviewId, ctx.user.id);
      await assertCan(ctx.supabase, access.organizationId, ctx.user.id, "sessions.view", access.role);

      // Slim list columns only (no CV text / full report); detail views load those.
      const scanned = await scanCandidateAndWalkInRows(ctx.supabase, {
        interviewIds: [input.interviewId],
        candidateSelect: CANDIDATE_LIST_WITH_SESSION,
        walkInSelect: WALKIN_SESSION_LIST,
        excludeArchived: true,
      });

      const { data: iv } = await ctx.supabase
        .from("interviews")
        .select("projectId")
        .eq("id", input.interviewId)
        .maybeSingle();
      const projectId = (iv?.projectId as string | null) ?? null;
      const roundMeta = projectId ? await loadRoundMeta(ctx.supabase, [projectId]) : null;

      const allRows: InterviewSessionsRow[] = [
        ...scanned.candidates.map((c) =>
          toInterviewCandidateRow(c, (roundMeta?.r2ByCandidateId[c.id] as InterviewCandidateRow["round2"]) ?? null),
        ),
        ...scanned.walkInSessions.map(toInterviewWalkInRow),
      ];
      const filtered = filterAndSortInterviewSessions(allRows, {
        search: input.search,
        status: input.status,
        decision: input.decision,
        since: input.since ?? null,
        sortKey: input.sortKey ?? null,
        sortDir: input.sortDir,
      });
      return {
        ...paginateRows(filtered, input.page, input.pageSize, { all: input.all, truncated: scanned.truncated }),
        scopeTotal: allRows.length,
        /** Header card: completed sessions in this interview (all pages). */
        completedCount: allRows.filter((r) => r.session?.status === "COMPLETED").length,
        hasLive: hasLiveSession(allRows),
      };
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).optional(),
        email: z.string().email().optional().or(z.literal("")),
        phone: z.string().optional(),
        gender: z.string().optional(),
        birthday: z.string().optional(),
        notes: z.string().optional(),
        education: z.string().optional(),
        school: z.string().optional(),
        major: z.string().optional(),
        graduationYear: z.number().int().optional(),
        workExperience: z.string().optional(),
        skills: z.array(z.string()).max(50).optional(),
        tailorInterview: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...rest } = input;
      const fields: Record<string, unknown> = { ...rest };
      if (rest.email !== undefined) fields.email = rest.email.trim().toLowerCase() || null;
      if (rest.phone !== undefined) fields.phone = rest.phone.replace(/[\s()-]/g, "") || null;
      if (rest.skills !== undefined) fields.skills = normalizeSkills(rest.skills);

      // Get candidate's interview to verify access
      const { data: candidate } = await ctx.supabase
        .from("candidates")
        .select("interviewId, skills, tailorInterview, tailoredQuestions")
        .eq("id", id)
        .single();

      if (!candidate) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const { role, organizationId } = await verifyInterviewAccess(
        ctx.supabase,
        candidate.interviewId,
        ctx.user.id,
      );
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.manage", role);

      const { data: updated, error } = await ctx.supabase
        .from("candidates")
        .update({ ...fields, updatedAt: new Date().toISOString() })
        .eq("id", id)
        .select("*, session:sessions!candidates_sessionId_fkey(*)")
        .single();

      if (error) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      }

      // Regenerate tailored questions only when skills changed (or tailoring was switched on without questions).
      const oldSkills = ((candidate.skills as string[] | null) ?? []).map((x) => x.toLowerCase()).sort().join("|");
      const newSkills = ((updated.skills as string[] | null) ?? []).map((x) => x.toLowerCase()).sort().join("|");
      const tailorOn = updated.tailorInterview !== false;
      let retailored = false;
      if (tailorOn && (oldSkills !== newSkills || (!candidate.tailoredQuestions && newSkills))) {
        await tailorCandidates(ctx.supabase, organizationId, candidate.interviewId, [updated]);
        retailored = true;
      }

      return { ...updated, retailored };
    }),

  remove: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { data: candidate } = await ctx.supabase
        .from("candidates")
        .select("interviewId")
        .eq("id", input.id)
        .single();

      if (!candidate) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const { role, organizationId } = await verifyInterviewAccess(
        ctx.supabase,
        candidate.interviewId,
        ctx.user.id,
      );
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.delete", role);

      // Deletion guard for MEMBER
      if (role === "MEMBER") {
        const { count } = await ctx.supabase
          .from("sessions")
          .select("*", { count: "exact", head: true })
          .eq("interviewId", candidate.interviewId)
          .in("status", ["IN_PROGRESS", "COMPLETED"]);

        if ((count ?? 0) > 0) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Cannot delete candidates from an interview with active or completed sessions. Contact an admin.",
          });
        }
      }

      await ctx.supabase.from("candidates").delete().eq("id", input.id);
      return { success: true };
    }),

  removeMany: protectedProcedure
    .input(z.object({ ids: z.array(z.string()).min(1) }))
    .mutation(async ({ ctx, input }) => {
      // Verify all belong to same interview and user has access
      const { data: candidates } = await ctx.supabase
        .from("candidates")
        .select("interviewId")
        .in("id", input.ids);

      const interviewIds = Array.from(
        new Set((candidates ?? []).map((c) => c.interviewId)),
      );

      await Promise.all(
        interviewIds.map(async (iid) => {
          const { role, organizationId } = await verifyInterviewAccess(
            ctx.supabase,
            iid,
            ctx.user.id,
          );
          await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.delete", role);

          if (role === "MEMBER") {
            const { count } = await ctx.supabase
              .from("sessions")
              .select("*", { count: "exact", head: true })
              .eq("interviewId", iid)
              .in("status", ["IN_PROGRESS", "COMPLETED"]);

            if ((count ?? 0) > 0) {
              throw new TRPCError({
                code: "FORBIDDEN",
                message:
                  "Cannot delete candidates from an interview with active or completed sessions.",
              });
            }
          }
        })
      );

      await ctx.supabase.from("candidates").delete().in("id", input.ids);
      return { deleted: input.ids.length };
    }),

  listAll: protectedProcedure
    .input(
      z.object({
        organizationId: z.string().optional(),
        projectId: z.string().optional(),
        /** @deprecated paging replaced the old fixed row limit; ignored. */
        limit: z.number().min(1).max(500).optional(),
        ...listPageInput,
        status: z.enum(ALL_SESSIONS_STATUS_FILTERS).default("ALL"),
        since: z.string().datetime({ offset: true }).nullish(),
        sinceIncludesCreated: z.boolean().optional(),
        round: z.union([z.literal("ALL"), z.number().int().min(1).max(9)]).default("ALL"),
        sortKey: z.enum(ALL_SESSIONS_SORT_KEYS).nullish().default("recent"),
      }),
    )
    .query(async ({ ctx, input }) => {
      // Get org IDs for the user
      const { data: memberships } = await ctx.supabase
        .from("organization_members")
        .select("organizationId")
        .eq("userId", ctx.user.id);

      let orgIds = (memberships ?? []).map(
        (m: { organizationId: string }) => m.organizationId,
      );

      if (input.organizationId) {
        if (!orgIds.includes(input.organizationId)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this organization" });
        }
        orgIds = [input.organizationId];
      }

      // Only orgs where the caller may monitor sessions.
      const viewable = await Promise.all(
        orgIds.map((id: string) => hasPermission(ctx.supabase, id, ctx.user.id, "sessions.view")),
      );
      orgIds = orgIds.filter((_: string, i: number) => viewable[i]);

      if (orgIds.length === 0)
        return EMPTY_ALL_SESSIONS;

      let projectIds: string[];
      if (input.projectId) {
        // The project must live in one of the caller's (selected) organizations.
        const { data: project } = await ctx.supabase
          .from("projects")
          .select("id")
          .eq("id", input.projectId)
          .in("organizationId", orgIds)
          .maybeSingle();
        const projAccess = !!project && (await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id));
        projectIds = projAccess ? [input.projectId] : [];
      } else {
        const { data: projects } = await ctx.supabase
          .from("projects")
          .select("id")
          .in("organizationId", orgIds);
        const allProjIds = (projects ?? []).map((p: { id: string }) => p.id);
        projectIds = await filterAccessibleProjectIds(ctx.supabase, allProjIds, ctx.user.id);
      }

      if (projectIds.length === 0)
        return EMPTY_ALL_SESSIONS;

      const { data: userInterviews } = await ctx.supabase
        .from("interviews")
        .select("id, title")
        .in("projectId", projectIds);

      const interviewIds = (userInterviews ?? []).map(
        (i: { id: string }) => i.id,
      );
      if (interviewIds.length === 0)
        return EMPTY_ALL_SESSIONS;

      const interviewMap = Object.fromEntries(
        (userInterviews ?? []).map((i) => [i.id, i.title]),
      );

      const scanned = await scanCandidateAndWalkInRows(ctx.supabase, {
        interviewIds,
        candidateSelect: CANDIDATE_LIST_ALL_WITH_SESSION,
        walkInSelect: WALKIN_SESSION_LIST_ALL,
        excludeArchived: false,
      });
      const needsRounds = input.round !== "ALL" || input.sortKey === "round";
      const r2CandidateIds = new Set(
        needsRounds ? (await loadRoundMeta(ctx.supabase, projectIds)).r2CandidateIds : [],
      );
      const allRows: AllSessionsRow[] = [
        ...scanned.candidates.map(toCandidateRow),
        ...scanned.walkInSessions.map(toWalkInRow),
      ];
      const filtered = filterAndSortAllSessions(
        allRows,
        {
          search: input.search,
          status: input.status,
          since: input.since ?? null,
          sinceIncludesCreated: input.sinceIncludesCreated,
          round: input.round,
          sortKey: input.sortKey ?? null,
          sortDir: input.sortDir,
        },
        r2CandidateIds,
      );
      return {
        ...paginateRows(filtered, input.page, input.pageSize, {
          all: input.all,
          truncated: scanned.truncated,
        }),
        /** Unfiltered row count in scope (for "x of y" / empty-state wording). */
        scopeTotal: allRows.length,
        /** Any live session anywhere in scope — keeps the page polling like before. */
        hasLive: hasLiveSession(allRows),
        interviewMap,
      };
    }),

  getByToken: publicProcedure
    .input(z.object({ token: z.string().min(1).max(200) }))
    .query(async ({ ctx, input }) => {
      const { data: candidate } = await ctx.supabase
        .from("candidates")
        .select(
          "*, session:sessions!candidates_sessionId_fkey(*), interview:interviews(*, questions(*))",
        )
        .eq("inviteToken", input.token)
        .single();

      if (!candidate) {
        if (await isRevokedInviteToken(input.token)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: EXPIRED_INVITE_MESSAGE });
        }
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Invalid invite link",
        });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const interview = candidate.interview as any;
      if (!interview) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Interview is no longer available",
        });
      }

      const expiresAt = (candidate.expiresAt as string | null) ?? null;
      const timeLimitMinutes = typeof interview.timeLimitMinutes === "number" ? (interview.timeLimitMinutes as number) : null;
      const view = (session: Record<string, unknown> | null) => {
        const status = session?.status as string | undefined;
        // Server-side verdict: pages show the expired screen on `expired: true` (no client clock maths).
        const expired = inviteLinkExpired({
          session: session as { status?: string | null; interviewBeganAt?: string | null } | null,
          expiresAt,
          timeLimitMinutes,
        });
        // Questions only while the link can still be used to take the interview.
        const usable = !expired && (status === "IN_PROGRESS" || inviteSessionAction(status) !== "reuse");
        return {
          ...projectCandidateForInvite(candidate),
          expired,
          ...(expired ? { expiredMessage: EXPIRED_INVITE_MESSAGE } : {}),
          session: projectInviteSessionForCandidate(session),
          interview: projectInterviewForCandidate(interview, { includeQuestions: usable }),
        };
      };

      // One-time link: if the candidate's tab vanished mid-interview, end it now.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const linked = (candidate as any).session;
      if (linked && typeof linked === "object" && !Array.isArray(linked)) {
        const session = await expireIfStale(linked);
        const expired = inviteLinkExpired({ session, expiresAt, timeLimitMinutes });
        if (session.status === "IN_PROGRESS" && !session.interviewBeganAt && !session.supersededAt && !expired) {
          // The link holder may pick up a not-yet-begun attempt (e.g. on another device).
          await ctx.supabase.from("sessions").update({ capabilityRequired: true }).eq("id", session.id);
          await issueSessionCapabilityCookie(session.id as string);
          void recordPreflightEvent({
            candidateId: candidate.id,
            sessionId: session.id,
            inviteToken: input.token,
            type: "link_opened",
            status: "done",
          });
        }
        return view(session);
      }

      // Expired with no attempt: nothing to record, just the expired page.
      if (inviteLinkExpired({ session: null, expiresAt })) return view(null);

      void recordPreflightEvent({
        candidateId: candidate.id,
        sessionId: candidate.sessionId ?? null,
        inviteToken: input.token,
        type: "link_opened",
        status: "done",
      });
      return view(null);
    }),
});

/**
 * Saved transcript, recording and counts for the candidate panel — for any
 * session status (in progress, ended early, completed, disqualified).
 */
async function loadSessionActivity(session: Record<string, unknown> | null, interviewId: string) {
  if (!session?.id) return null;
  const sessionId = session.id as string;
  const { data: msgs } = await supabaseAdmin
    .from("messages")
    .select("id, role, content, contentType, questionId, timestamp, transcription")
    .eq("sessionId", sessionId)
    .order("timestamp", { ascending: true });
  const messages = ((msgs ?? []) as (ActivityMessage & { id: string })[]).filter(
    (m) => !m.contentType || m.contentType === "TEXT",
  );
  let recordingUrl: string | null = null;
  const stored = session.audioRecordingUrl as string | null;
  if (stored && !session.mediaClearedAt) {
    try {
      const { data: iv } = await supabaseAdmin
        .from("interviews")
        .select("project:projects(organizationId)")
        .eq("id", interviewId)
        .maybeSingle();
      const orgId = (iv?.project as { organizationId?: string } | null)?.organizationId;
      if (orgId) recordingUrl = await resolveSessionSignedUrl("recordings", stored, sessionId, orgId);
    } catch {
      recordingUrl = null;
    }
  }
  const last = lastMessageAt(messages);
  return {
    messages,
    messageCount: messages.length,
    candidateLines: messages.filter((m) => String(m.role).toUpperCase() === "USER").length,
    questionsAnswered: countAnsweredQuestions(messages),
    durationSeconds: effectiveDurationSeconds(session as never, last),
    firstMessageAt: messages[0]?.timestamp ?? null,
    lastMessageAt: last,
    recordingUrl,
    hasRecording: !!stored && !session.mediaClearedAt,
  };
}
