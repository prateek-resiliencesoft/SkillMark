import { nanoid } from "@/lib/id";
import { assertCan, getPermissions, hasPermission, permissionDeniedMessage, projectOrgId } from "../permissions";
import { INTERVIEW_TEMPLATES } from "@/lib/interview-templates";
import {
  dashboardSessionStatusBucket,
  emptyDashboardStatusBreakdown,
} from "@/lib/preflight";
import { resolveJobRole } from "@/lib/job-role";
import { getSessionOverallScore } from "@/lib/session-score";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { MAX_LIST_PAGE_SIZE, chunkIds, ilikeTerm, paginateRows, scanAll } from "@/lib/list-paging";
import { compactListInsights, listMessageCount } from "@/lib/list-row-compact";
import {
  INTERVIEW_LIST_SORT_KEYS,
  filterAndSortInterviews,
  type InterviewListRow,
} from "@/lib/session-lists/interviews";
import { loadRoundMeta } from "../session-list-scan";

// Rows come from an untyped PostgREST client (as before this change).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InterviewListItem = any;
import { normalizeInterviewerGender, resolveInterviewerName } from "@/lib/interviewer-persona";
import { effectiveIntegrityConfig, type IntegrityConfigInput } from "@/lib/integrity/config";
import { projectInterviewForCandidate } from "@/lib/session-redact";
import {
  
  filterAccessibleProjectIds,
  getEffectiveProjectRole,
  getOrgMembership,
  hasProjectAccess,
  protectedProcedure,
  publicProcedure,
  router,
  type MemberRole,
} from "../trpc";

function emptyDashboard() {
  return {
    totalInterviews: 0,
    totalSessions: 0,
    totalQuestions: 0,
    totalDuration: 0,
    totalMessages: 0,
    completionRate: 0,
    avgSessionDuration: 0,
    avgMessagesPerSession: 0,
    avgCandidateScore: 0,
    scoredSessions: 0,
    beganInterview: 0,
    daily: [] as {
      date: string;
      sessions: number;
      sessionMinutes: number;
      messages: number;
      interviews: number;
      questions: number;
    }[],
    questionTypeBreakdown: {
      OPEN_ENDED: 0,
      SINGLE_CHOICE: 0,
      MULTIPLE_CHOICE: 0,
      CODING: 0,
      WHITEBOARD: 0,
      RESEARCH: 0,
    },
    statusBreakdown: emptyDashboardStatusBreakdown(),
    topThemes: [] as { theme: string; count: number }[],
    recentSessions: [] as {
      id: string;
      interviewId: string;
      name: string;
      status: string;
      duration: number;
      messages: number;
      date: string;
      score: number | null;
    }[],
  };
}

/* ------------------------------------------------------------------ */
/*  Helper: verify the caller has access to an interview via org      */
/* ------------------------------------------------------------------ */

async function getInterviewWithAccess(
  supabase: Parameters<typeof getOrgMembership>[0],
  interviewId: string,
  userId: string,
  options: { write?: boolean } = {},
) {
  const { data: interview } = await supabase
    .from("interviews")
    .select("*, project:projects!inner(id, organizationId)")
    .eq("id", interviewId)
    .single();

  if (!interview) return null;

  const project = interview.project as unknown as {
    id: string;
    organizationId: string;
  };

  const membership = await getOrgMembership(
    supabase,
    project.organizationId,
    userId,
    options,
  );

  if (!membership) return null;

  const projectAccess = await hasProjectAccess(supabase, project.id, userId);
  if (!projectAccess) return null;

  const effectiveRole = await getEffectiveProjectRole(
    supabase,
    project.id,
    userId,
    membership.role,
  );

  return { interview, orgId: project.organizationId, role: effectiveRole };
}

/** Project must belong to one of `orgIds` (when given) and pass the project ACL. */
async function projectInScope(
  supabase: Parameters<typeof getOrgMembership>[0],
  projectId: string,
  userId: string,
  orgIds?: string[],
): Promise<boolean> {
  if (orgIds) {
    const { data: project } = await supabase
      .from("projects")
      .select("organizationId")
      .eq("id", projectId)
      .maybeSingle();
    if (!project || !orgIds.includes(project.organizationId as string)) return false;
  }
  return hasProjectAccess(supabase, projectId, userId);
}

type InterviewAccess = { role: MemberRole; orgId: string; interview: { userId?: string | null } };

/**
 * Edit needs "interviews.edit"; someone else's interview also needs "interviews.edit_any"
 * (by default ADMIN+, so MEMBERs still only change interviews they created).
 */
async function assertCanEditInterview(
  supabase: Parameters<typeof getOrgMembership>[0],
  result: InterviewAccess,
  userId: string,
) {
  const perms = await getPermissions(supabase, result.orgId, userId, result.role);
  if (!perms.has("interviews.edit")) {
    throw new TRPCError({ code: "FORBIDDEN", message: permissionDeniedMessage("interviews.edit") });
  }
  if (result.interview.userId !== userId && !perms.has("interviews.edit_any")) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "You can only edit interviews you created. Ask an admin for broader access.",
    });
  }
}

/**
 * Delete needs "interviews.delete". Without "interviews.edit_any" only own interviews with no
 * active/completed sessions can be deleted (the old MEMBER rule).
 */
async function assertCanDeleteInterview(
  supabase: Parameters<typeof getOrgMembership>[0],
  result: InterviewAccess,
  interviewId: string,
  userId: string,
) {
  const perms = await getPermissions(supabase, result.orgId, userId, result.role);
  if (!perms.has("interviews.delete")) {
    throw new TRPCError({ code: "FORBIDDEN", message: permissionDeniedMessage("interviews.delete") });
  }
  if (perms.has("interviews.edit_any")) return;
  if (result.interview.userId !== userId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "You can only delete interviews you created. Ask an admin for broader access.",
    });
  }
  const { count } = await supabase
    .from("sessions")
    .select("*", { count: "exact", head: true })
    .eq("interviewId", interviewId)
    .in("status", ["IN_PROGRESS", "COMPLETED"]);
  if ((count ?? 0) > 0) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Cannot delete an interview with active or completed sessions. Contact an admin.",
    });
  }
}

async function resolveDefaultProject(
  supabase: Parameters<typeof getOrgMembership>[0],
  userId: string,
): Promise<string | null> {
  const { data: membership } = await supabase
    .from("organization_members")
    .select("organizationId")
    .eq("userId", userId)
    .limit(1)
    .single();

  if (!membership) return null;

  const { data: defaultProject } = await supabase
    .from("projects")
    .select("id")
    .eq("organizationId", membership.organizationId)
    .order("createdAt", { ascending: true })
    .limit(1)
    .single();

  return defaultProject?.id ?? null;
}

export const interviewRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.string().optional(),
          projectId: z.string().optional(),
          /** Legacy mode (no `page`): newest `limit` interviews. */
          limit: z.number().min(1).max(100).default(20),
          cursor: z.string().optional(),
          /** Paged mode: server-side search / filters / sort with an exact total. */
          page: z.number().int().min(0).optional(),
          pageSize: z.number().int().min(1).max(MAX_LIST_PAGE_SIZE).default(10),
          search: z.string().max(200).optional(),
          status: z.enum(["ALL", "SHAREABLE", "INVITE_ONLY"]).default("ALL"),
          since: z.string().datetime({ offset: true }).nullish(),
          round: z.union([z.literal("ALL"), z.number().int().min(1).max(9)]).default("ALL"),
          sortKey: z.enum(INTERVIEW_LIST_SORT_KEYS).nullish().default("date"),
          sortDir: z.enum(["asc", "desc"]).default("desc"),
          all: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const limit = input?.limit ?? 20;
      const paged = input?.page !== undefined;
      const empty = { interviews: [], nextCursor: undefined, total: 0, page: 0, pageCount: 1, truncated: false };

      // If orgId given, verify membership
      if (input?.organizationId) {
        const membership = await getOrgMembership(
          ctx.supabase,
          input.organizationId,
          ctx.user.id,
        );
        if (!membership) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "You are not a member of this organization",
          });
        }
        await assertCan(ctx.supabase, input.organizationId, ctx.user.id, "interviews.view", membership.role);
      }

      // Resolve which projects the caller may list.
      let scopeProjectIds: string[];
      if (input?.projectId) {
        const projAccess = await projectInScope(
          ctx.supabase,
          input.projectId,
          ctx.user.id,
          input.organizationId ? [input.organizationId] : undefined,
        );
        if (!projAccess) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "You do not have access to this project",
          });
        }
        const listOrgId = await projectOrgId(ctx.supabase, input.projectId);
        if (!listOrgId || !(await hasPermission(ctx.supabase, listOrgId, ctx.user.id, "interviews.view"))) {
          return empty;
        }
        scopeProjectIds = [input.projectId];
      } else if (input?.organizationId) {
        const { data: orgProjects } = await ctx.supabase
          .from("projects")
          .select("id")
          .eq("organizationId", input.organizationId);
        const allProjIds = (orgProjects ?? []).map((p: { id: string }) => p.id);
        scopeProjectIds = await filterAccessibleProjectIds(
          ctx.supabase,
          allProjIds,
          ctx.user.id,
        );
        if (scopeProjectIds.length === 0) return empty;
      } else {
        const { data: memberships } = await ctx.supabase
          .from("organization_members")
          .select("organizationId")
          .eq("userId", ctx.user.id);

        const memberOrgIds = (memberships ?? []).map(
          (m: { organizationId: string }) => m.organizationId,
        );
        const viewable = await Promise.all(
          memberOrgIds.map((id: string) => hasPermission(ctx.supabase, id, ctx.user.id, "interviews.view")),
        );
        const orgIds = memberOrgIds.filter((_: string, i: number) => viewable[i]);
        if (orgIds.length === 0) return empty;

        const { data: allProjects } = await ctx.supabase
          .from("projects")
          .select("id")
          .in("organizationId", orgIds);
        const allProjIds = (allProjects ?? []).map((p: { id: string }) => p.id);
        scopeProjectIds = await filterAccessibleProjectIds(
          ctx.supabase,
          allProjIds,
          ctx.user.id,
        );
        if (scopeProjectIds.length === 0) return empty;
      }

      // Counts only — never ship every session / question id per interview.
      const LIST_SELECT = "*, questions(count), sessions(count), project:projects!inner(id, organizationId)";
      const baseQuery = () =>
        ctx.supabase
          .from("interviews")
          .select(LIST_SELECT)
          .in("projectId", scopeProjectIds)
          // Per-round interviews of AI next rounds are reached from the candidate's rounds, not listed.
          .is("roundOwnerCandidateId", null)
          .order("updatedAt", { ascending: false })
          .order("id", { ascending: false });

      let rows: Record<string, unknown>[];
      let truncated = false;
      if (paged) {
        const res = await scanAll<Record<string, unknown>>(() => baseQuery());
        rows = res.rows;
        truncated = res.truncated;
      } else {
        let query = baseQuery().limit(limit + 1);
        if (input?.cursor) {
          const { data: cursorRow } = await ctx.supabase
            .from("interviews")
            .select("updatedAt")
            .eq("id", input.cursor)
            .single();
          if (cursorRow) {
            query = query.lte("updatedAt", cursorRow.updatedAt);
          }
        }
        const { data: raw } = await query;
        rows = (raw ?? []) as Record<string, unknown>[];
      }

      const countOf = (v: unknown) => listMessageCount(v);
      const shaped = rows.map((i) => ({
        ...i,
        _count: { questions: countOf(i.questions), sessions: countOf(i.sessions) },
        questions: undefined,
        sessions: undefined,
      })) as unknown as (InterviewListRow & Record<string, unknown>)[];

      let pageRows: typeof shaped;
      let total = shaped.length;
      let page = 0;
      let pageCount = 1;
      let nextCursor: string | undefined;
      if (paged && input) {
        let r2InterviewIds = new Set<string>();
        if (input.round !== "ALL") {
          const meta = await loadRoundMeta(ctx.supabase, scopeProjectIds);
          const ids = new Set<string>();
          for (const chunk of chunkIds(meta.r2CandidateIds)) {
            const { data: cands } = await ctx.supabase.from("candidates").select("interviewId").in("id", chunk);
            for (const c of cands ?? []) if (c.interviewId) ids.add(c.interviewId as string);
          }
          r2InterviewIds = ids;
        }
        const filtered = filterAndSortInterviews(
          shaped,
          {
            search: input.search,
            status: input.status,
            since: input.since ?? null,
            round: input.round,
            sortKey: input.sortKey ?? null,
            sortDir: input.sortDir,
          },
          r2InterviewIds,
        );
        const p = paginateRows(filtered, input.page ?? 0, input.pageSize, { all: input.all, truncated });
        pageRows = p.rows;
        total = p.total;
        page = p.page;
        pageCount = p.pageCount;
      } else {
        pageRows = shaped.slice(0, limit);
        if (rows.length > limit) nextCursor = rows[limit - 1].id as string;
      }

      const pageIds = pageRows.map((i) => i.id as string);
      const formByInterview = new Map<
        string,
        { id: string; name: string; publicId: string }
      >();
      if (pageIds.length) {
        const { data: forms } = await ctx.supabase
          .from("interview_forms")
          .select("id, name, publicId, interviewId")
          .in("interviewId", pageIds);
        for (const f of forms ?? []) {
          if (!f.interviewId || formByInterview.has(f.interviewId)) continue;
          formByInterview.set(f.interviewId, {
            id: f.id,
            name: f.name,
            publicId: f.publicId,
          });
        }
      }

      const interviews = pageRows.map((iv) => ({
        ...iv,
        formSource: formByInterview.get(iv.id) ?? null,
      })) as unknown as InterviewListItem[];

      return { interviews, nextCursor, total, page, pageCount, truncated };
    }),

  /** Light id + title list for pickers / filters (no cap at 20, no counts). */
  options: protectedProcedure
    .input(z.object({ projectId: z.string(), search: z.string().max(200).optional() }))
    .query(async ({ ctx, input }) => {
      const projAccess = await projectInScope(ctx.supabase, input.projectId, ctx.user.id);
      if (!projAccess) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to this project" });
      }
      const listOrgId = await projectOrgId(ctx.supabase, input.projectId);
      if (!listOrgId || !(await hasPermission(ctx.supabase, listOrgId, ctx.user.id, "interviews.view"))) {
        return { options: [] as { id: string; title: string }[], truncated: false };
      }
      const pattern = input.search ? ilikeTerm(input.search) : "";
      const res = await scanAll<{ id: string; title: string }>(() => {
        let q = ctx.supabase
          .from("interviews")
          .select("id, title")
          .eq("projectId", input.projectId)
          .is("roundOwnerCandidateId", null);
        if (pattern) q = q.ilike("title", pattern);
        return q.order("updatedAt", { ascending: false }).order("id", { ascending: false });
      });
      return { options: res.rows, truncated: res.truncated };
    }),

  getById: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const result = await getInterviewWithAccess(
        ctx.supabase,
        input.id,
        ctx.user.id,
      );

      if (!result || !(await hasPermission(ctx.supabase, result.orgId, ctx.user.id, "interviews.view", result.role))) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Interview not found",
        });
      }

      // Re-fetch with full data
      const { data: interview } = await ctx.supabase
        .from("interviews")
        .select("*, questions(*), sessions(id)")
        .eq("id", input.id)
        .order("order", { referencedTable: "questions", ascending: true })
        .single();

      if (!interview) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      return {
        ...interview,
        _count: {
          sessions: (interview.sessions as { id: string }[])?.length ?? 0,
        },
      };
    }),

  getBySlug: publicProcedure
    .input(z.object({ slug: z.string() }))
    .query(async ({ ctx, input }) => {
      const { data: interview } = await ctx.supabase
        .from("interviews")
        .select("*, questions(*)")
        .eq("publicSlug", input.slug)
        .eq("isActive", true)
        .order("order", { referencedTable: "questions", ascending: true })
        .single();

      if (!interview) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Interview not found",
        });
      }

      // Invitees load questions through their personal link, never the public slug.
      const safeInterview = projectInterviewForCandidate(interview, {
        includeQuestions: !interview.requireInvite,
      });
      return {
        ...safeInterview,
        id: interview.id as string,
        title: interview.title as string,
        aiName: interview.aiName as string,
        mode: interview.mode as string,
        questions: safeInterview?.questions ?? [],
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        projectId: z.string().optional(),
        title: z.string().min(1),
        description: z.string().optional(),
        objective: z.string().optional(),
        jobRole: z.string().max(80).optional(),
        assessmentCriteria: z
          .array(z.object({ name: z.string(), description: z.string() }))
          .optional(),
        chatEnabled: z.boolean().default(true),
        voiceEnabled: z.boolean().default(false),
        videoEnabled: z.boolean().default(false),
        aiName: z.string().optional(),
        aiGender: z.enum(["FEMALE", "MALE"]).optional(),
        aiTone: z
          .enum(["CASUAL", "PROFESSIONAL", "FORMAL", "FRIENDLY"])
          .default("PROFESSIONAL"),
        followUpDepth: z
          .enum(["LIGHT", "MODERATE", "DEEP"])
          .default("MODERATE"),
        language: z.string().default("en"),
        timeLimitMinutes: z.number().int().min(1).optional(),
        llmProvider: z.string().optional(),
        llmModel: z.string().optional(),
        antiCheatingEnabled: z.boolean().default(false),
        headMovementDetectionEnabled: z.boolean().default(false),
        integrityChecksEnabled: z.boolean().default(false),
        livenessChallengesEnabled: z.boolean().default(false),
        autoLeftFollowup: z.boolean().default(true),
        completionNotifyMembers: z
          .array(
            z.object({
              userId: z.string().uuid(),
              phone: z.string().min(8).max(20),
              name: z.string().max(120).optional(),
            }),
          )
          .max(20)
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let projectId = input.projectId;

      if (!projectId) {
        // Auto-resolve: pick the user's first org's first project
        const { data: membership } = await ctx.supabase
          .from("organization_members")
          .select("organizationId")
          .eq("userId", ctx.user.id)
          .limit(1)
          .single();

        if (!membership) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "No organization found",
          });
        }

        const { data: defaultProject } = await ctx.supabase
          .from("projects")
          .select("id")
          .eq("organizationId", membership.organizationId)
          .order("createdAt", { ascending: true })
          .limit(1)
          .single();

        if (!defaultProject) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "No project found. Create a project first.",
          });
        }

        projectId = defaultProject.id;
      }

      const { data: project } = await ctx.supabase
        .from("projects")
        .select("id, organizationId")
        .eq("id", projectId)
        .single();

      if (!project) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Project not found",
        });
      }

      const membership = await getOrgMembership(
        ctx.supabase,
        project.organizationId,
        ctx.user.id,
        { write: true },
      );
      if (!membership) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You are not a member of this organization",
        });
      }

      const projAccess = await hasProjectAccess(
        ctx.supabase,
        project.id,
        ctx.user.id,
      );
      if (!projAccess) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You do not have access to this project",
        });
      }

      const effectiveRole = await getEffectiveProjectRole(
        ctx.supabase,
        project.id,
        ctx.user.id,
        membership.role,
      );
      await assertCan(ctx.supabase, project.organizationId, ctx.user.id, "interviews.create", effectiveRole);

      const { assertQuota } = await import("../quotas");
      await assertQuota(ctx.supabase, project.organizationId, "interviews", 1);

      const { data: orgDefaults } = await ctx.supabase
        .from("organizations")
        .select("defaultInterviewerGender")
        .eq("id", project.organizationId)
        .maybeSingle();
      const aiGender = normalizeInterviewerGender(
        input.aiGender ?? (orgDefaults as { defaultInterviewerGender?: string } | null)?.defaultInterviewerGender,
      );
      const aiName = resolveInterviewerName(input.aiName, aiGender);

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { projectId: _pid, aiName: _n, aiGender: _g, jobRole: _jr, ...rest } = input;
      const jobRole =
        resolveJobRole({
          jobRole: input.jobRole,
          title: input.title,
          objective: input.objective,
        }) ?? null;
      const { data: interview, error } = await ctx.supabase
        .from("interviews")
        .insert({
          ...rest,
          ...effectiveIntegrityConfig(rest),
          jobRole,
          projectId,
          userId: ctx.user.id,
          requireInvite: true,
          aiGender,
          aiName,
        })
        .select()
        .single();

      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      return interview;
    }),

  createFromTemplate: protectedProcedure
    .input(
      z.object({
        templateId: z.string(),
        projectId: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const template = INTERVIEW_TEMPLATES.find((t) => t.id === input.templateId);
      if (!template) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Template not found",
        });
      }

      const projectId =
        input.projectId ?? (await resolveDefaultProject(ctx.supabase, ctx.user.id));
      if (!projectId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No project found" });
      }

      const { data: project } = await ctx.supabase
        .from("projects")
        .select("id, organizationId")
        .eq("id", projectId)
        .single();

      if (!project) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
      }

      const membership = await getOrgMembership(
        ctx.supabase,
        project.organizationId,
        ctx.user.id,
        { write: true },
      );
      if (!membership) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You are not a member of this organization",
        });
      }

      const hasAccess = await hasProjectAccess(ctx.supabase, projectId, ctx.user.id);
      if (!hasAccess) {
        throw new TRPCError({ code: "FORBIDDEN", message: "No access to project" });
      }

      const effectiveRole = await getEffectiveProjectRole(
        ctx.supabase,
        project.id,
        ctx.user.id,
        membership.role,
      );
      await assertCan(ctx.supabase, project.organizationId, ctx.user.id, "interviews.create", effectiveRole);

      const { assertQuota } = await import("../quotas");
      await assertQuota(ctx.supabase, project.organizationId, "interviews", 1);

      const { data: orgDefaults } = await ctx.supabase
        .from("organizations")
        .select("defaultInterviewerGender")
        .eq("id", project.organizationId)
        .maybeSingle();
      const aiGender = normalizeInterviewerGender(
        (orgDefaults as { defaultInterviewerGender?: string } | null)?.defaultInterviewerGender,
      );
      const aiName = resolveInterviewerName(undefined, aiGender);

      const { data: interview, error } = await ctx.supabase
        .from("interviews")
        .insert({
          title: template.title,
          description: template.description,
          objective: template.objective,
          jobRole: resolveJobRole({
            title: template.title,
            objective: template.objective,
          }),
          aiGender,
          aiName,
          aiTone: template.aiTone,
          followUpDepth: template.followUpDepth,
          assessmentCriteria: template.assessmentCriteria,
          chatEnabled: template.chatEnabled,
          voiceEnabled: template.voiceEnabled,
          videoEnabled: template.videoEnabled,
          timeLimitMinutes: template.timeLimitMinutes ?? null,
          projectId,
          userId: ctx.user.id,
          requireInvite: true,
        })
        .select()
        .single();

      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      if (template.questions.length > 0) {
        const questionRows = template.questions.map((q) => ({
          interviewId: interview.id,
          text: q.text,
          type: q.type,
          order: q.order,
          isRequired: q.isRequired ?? true,
          probeOnShort: q.probeOnShort ?? true,
          options: q.options ?? null,
          description: q.description ?? null,
        }));

        await ctx.supabase.from("questions").insert(questionRows);
      }

      return interview;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        title: z.string().min(1).optional(),
        description: z.string().optional(),
        objective: z.string().optional(),
        jobRole: z.string().max(80).nullable().optional(),
        assessmentCriteria: z
          .array(z.object({ name: z.string(), description: z.string() }))
          .optional(),
        chatEnabled: z.boolean().optional(),
        voiceEnabled: z.boolean().optional(),
        videoEnabled: z.boolean().optional(),
        aiPersona: z.string().optional(),
        aiName: z.string().optional(),
        aiGender: z.enum(["FEMALE", "MALE"]).optional(),
        aiTone: z
          .enum(["CASUAL", "PROFESSIONAL", "FORMAL", "FRIENDLY"])
          .optional(),
        followUpDepth: z.enum(["LIGHT", "MODERATE", "DEEP"]).optional(),
        language: z.string().optional(),
        llmProvider: z.string().optional(),
        llmModel: z.string().optional(),
        isActive: z.boolean().optional(),
        timeLimitMinutes: z.number().nullable().optional(),
        customBranding: z.any().optional(),
        requireInvite: z.boolean().optional(),
        invitedEmails: z.array(z.string().email()).optional(),
        antiCheatingEnabled: z.boolean().optional(),
        headMovementDetectionEnabled: z.boolean().optional(),
        integrityChecksEnabled: z.boolean().optional(),
        livenessChallengesEnabled: z.boolean().optional(),
        autoLeftFollowup: z.boolean().optional(),
        completionNotifyMembers: z
          .array(
            z.object({
              userId: z.string().uuid(),
              phone: z.string().min(8).max(20),
              name: z.string().max(120).optional(),
            }),
          )
          .max(20)
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await getInterviewWithAccess(
        ctx.supabase,
        input.id,
        ctx.user.id,
        { write: true },
      );
      if (!result) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      await assertCanEditInterview(ctx.supabase, result, ctx.user.id);

      const { id, ...data } = input;
      const nextGender = normalizeInterviewerGender(
        data.aiGender ?? (result.interview as { aiGender?: string }).aiGender,
      );
      if (data.aiGender || data.aiName !== undefined) {
        data.aiName = resolveInterviewerName(
          data.aiName ?? result.interview.aiName,
          data.aiGender ?? nextGender,
        );
        if (data.aiGender) data.aiGender = nextGender;
      }
      if (data.jobRole !== undefined) {
        data.jobRole =
          resolveJobRole({
            jobRole: data.jobRole,
            title: data.title ?? result.interview.title,
            objective: data.objective ?? result.interview.objective,
          }) ?? null;
      } else if (data.title !== undefined || data.objective !== undefined) {
        // Keep role in sync when title/objective change and no role was stored yet.
        const existingRole = (result.interview as { jobRole?: string | null }).jobRole;
        if (!existingRole?.trim()) {
          data.jobRole =
            resolveJobRole({
              title: data.title ?? result.interview.title,
              objective: data.objective ?? result.interview.objective,
            }) ?? null;
        }
      }
      const touchesIntegrity = (
        ["antiCheatingEnabled", "headMovementDetectionEnabled", "integrityChecksEnabled", "livenessChallengesEnabled"] as const
      ).some((k) => data[k] !== undefined);
      if (touchesIntegrity) {
        Object.assign(data, effectiveIntegrityConfig({ ...(result.interview as IntegrityConfigInput), ...data }));
      }
      const { data: interview, error } = await ctx.supabase
        .from("interviews")
        .update(data)
        .eq("id", id)
        .select("*")
        .single();

      if (error) {
        throw new TRPCError({
          code:
            error.code === "PGRST116" ? "NOT_FOUND" : "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      return interview;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const result = await getInterviewWithAccess(
        ctx.supabase,
        input.id,
        ctx.user.id,
        { write: true },
      );
      if (!result) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      await assertCanDeleteInterview(ctx.supabase, result, input.id, ctx.user.id);

      await ctx.supabase.from("interviews").delete().eq("id", input.id);
      return { success: true };
    }),

  deleteMany: protectedProcedure
    .input(z.object({ ids: z.array(z.string()).min(1) }))
    .mutation(async ({ ctx, input }) => {
      await Promise.all(
        input.ids.map(async (id) => {
          const result = await getInterviewWithAccess(
            ctx.supabase,
            id,
            ctx.user.id,
            { write: true },
          );
          if (!result) {
            throw new TRPCError({ code: "NOT_FOUND" });
          }
          await assertCanDeleteInterview(ctx.supabase, result, id, ctx.user.id);
        }),
      );

      await ctx.supabase.from("interviews").delete().in("id", input.ids);
      return { success: true, count: input.ids.length };
    }),

  publish: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const result = await getInterviewWithAccess(
        ctx.supabase,
        input.id,
        ctx.user.id,
        { write: true },
      );
      if (!result) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      await assertCanEditInterview(ctx.supabase, result, ctx.user.id);

      const slug = result.interview.publicSlug ?? nanoid(10);

      await ctx.supabase
        .from("interviews")
        .update({ publicSlug: slug, isActive: true })
        .eq("id", input.id);

      return { slug };
    }),

  unpublish: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const result = await getInterviewWithAccess(
        ctx.supabase,
        input.id,
        ctx.user.id,
        { write: true },
      );
      if (!result) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      await assertCanEditInterview(ctx.supabase, result, ctx.user.id);

      await ctx.supabase
        .from("interviews")
        .update({ isActive: false })
        .eq("id", input.id);

      return { success: true };
    }),

  duplicate: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const result = await getInterviewWithAccess(
        ctx.supabase,
        input.id,
        ctx.user.id,
        { write: true },
      );
      if (!result) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      await assertCan(ctx.supabase, result.orgId, ctx.user.id, "interviews.create", result.role);

      const source = result.interview;
      const sourceQuestions = ((
        await ctx.supabase
          .from("questions")
          .select("*")
          .eq("interviewId", source.id)
          .order("order", { ascending: true })
      ).data ?? []) as Array<{
        order: number;
        text: string;
        description: string | null;
        type: string;
        options: unknown;
        starterCode: unknown;
        validationRules: unknown;
        followUpPrompts: unknown;
        probeOnShort: boolean;
        probeThreshold: number | null;
        showIf: unknown;
        skipIf: unknown;
        timeLimitSeconds: number | null;
        isRequired: boolean;
        allowFileUpload: boolean;
        allowedFileTypes: string[];
      }>;

      const { data: newInterview, error } = await ctx.supabase
        .from("interviews")
        .insert({
          title: `${source.title} (Copy)`,
          description: source.description,
          objective: source.objective,
          jobRole:
            (source as { jobRole?: string | null }).jobRole ??
            resolveJobRole({
              title: source.title,
              objective: source.objective as string | null,
            }),
          assessmentCriteria: source.assessmentCriteria,
          chatEnabled: source.chatEnabled,
          voiceEnabled: source.voiceEnabled,
          videoEnabled: source.videoEnabled,
          userId: ctx.user.id,
          projectId: source.projectId,
          aiPersona: source.aiPersona,
          aiName: source.aiName,
          aiGender: (source as { aiGender?: string }).aiGender ?? "FEMALE",
          aiTone: source.aiTone,
          followUpDepth: source.followUpDepth,
          language: source.language,
          llmProvider: source.llmProvider,
          llmModel: source.llmModel,
          isActive: false,
          timeLimitMinutes: source.timeLimitMinutes,
          customBranding: source.customBranding,
          publicSlug: null,
          requireInvite: source.requireInvite,
          invitedEmails: source.invitedEmails,
          antiCheatingEnabled: source.antiCheatingEnabled,
          ...effectiveIntegrityConfig(source as IntegrityConfigInput),
        })
        .select()
        .single();

      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      if (sourceQuestions.length > 0) {
        await ctx.supabase.from("questions").insert(
          sourceQuestions.map((q) => ({
            interviewId: newInterview.id,
            order: q.order,
            text: q.text,
            description: q.description,
            type: q.type,
            options: q.options,
            starterCode: q.starterCode,
            validationRules: q.validationRules,
            followUpPrompts: q.followUpPrompts,
            probeOnShort: q.probeOnShort,
            probeThreshold: q.probeThreshold,
            showIf: q.showIf,
            skipIf: q.skipIf,
            timeLimitSeconds: q.timeLimitSeconds,
            isRequired: q.isRequired,
            allowFileUpload: q.allowFileUpload,
            allowedFileTypes: q.allowedFileTypes,
          })),
        );
      }

      const { data: result2 } = await ctx.supabase
        .from("interviews")
        .select("*, questions(*)")
        .eq("id", newInterview.id)
        .order("order", { referencedTable: "questions", ascending: true })
        .single();

      return result2;
    }),

  stats: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.string().optional(),
          projectId: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      // Get all org IDs for the user
      const { data: memberships } = await ctx.supabase
        .from("organization_members")
        .select("organizationId")
        .eq("userId", ctx.user.id);

      let orgIds = (memberships ?? []).map(
        (m: { organizationId: string }) => m.organizationId,
      );

      if (input?.organizationId) {
        if (!orgIds.includes(input.organizationId)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "You are not a member of this organization",
          });
        }
        orgIds = [input.organizationId];
      }

      if (orgIds.length === 0) {
        return {
          totalInterviews: 0,
          totalSessions: 0,
          recentSessions: 0,
          completionRate: 0,
        };
      }

      let projectIds: string[];
      if (input?.projectId) {
        const projAccess = await projectInScope(
          ctx.supabase,
          input.projectId,
          ctx.user.id,
          orgIds,
        );
        projectIds = projAccess ? [input.projectId] : [];
      } else {
        const { data: projects } = await ctx.supabase
          .from("projects")
          .select("id")
          .in("organizationId", orgIds);
        const allProjIds = (projects ?? []).map((p: { id: string }) => p.id);
        projectIds = await filterAccessibleProjectIds(
          ctx.supabase,
          allProjIds,
          ctx.user.id,
        );
      }
      if (projectIds.length === 0) {
        return {
          totalInterviews: 0,
          totalSessions: 0,
          recentSessions: 0,
          completionRate: 0,
        };
      }

      const { data: userInterviews } = await ctx.supabase
        .from("interviews")
        .select("id")
        .in("projectId", projectIds);

      const interviewIds = (userInterviews ?? []).map(
        (i: { id: string }) => i.id,
      );

      let totalSessions = 0;
      let recentSessions = 0;
      let completedSessions = 0;

      if (interviewIds.length > 0) {
        const { count: total } = await ctx.supabase
          .from("sessions")
          .select("*", { count: "exact", head: true })
          .in("interviewId", interviewIds);

        const { count: recent } = await ctx.supabase
          .from("sessions")
          .select("*", { count: "exact", head: true })
          .in("interviewId", interviewIds)
          .gte(
            "createdAt",
            new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
          );

        const { count: completed } = await ctx.supabase
          .from("sessions")
          .select("*", { count: "exact", head: true })
          .in("interviewId", interviewIds)
          .eq("status", "COMPLETED");

        totalSessions = total ?? 0;
        recentSessions = recent ?? 0;
        completedSessions = completed ?? 0;
      }

      const completionRate =
        totalSessions > 0 ? (completedSessions / totalSessions) * 100 : 0;

      return {
        totalInterviews: interviewIds.length,
        totalSessions,
        recentSessions,
        completionRate: Math.round(completionRate),
      };
    }),

  dashboardStats: protectedProcedure
    .input(z.object({ projectId: z.string().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const { data: memberships } = await ctx.supabase
        .from("organization_members")
        .select("organizationId")
        .eq("userId", ctx.user.id);

      const orgIds = (memberships ?? []).map(
        (m: { organizationId: string }) => m.organizationId,
      );
      if (orgIds.length === 0) return emptyDashboard();

      let projectIds: string[];
      if (input?.projectId) {
        const ok = await projectInScope(
          ctx.supabase,
          input.projectId,
          ctx.user.id,
          orgIds,
        );
        projectIds = ok ? [input.projectId] : [];
      } else {
        const { data: projects } = await ctx.supabase
          .from("projects")
          .select("id")
          .in("organizationId", orgIds);
        const allProjIds = (projects ?? []).map((p: { id: string }) => p.id);
        projectIds = await filterAccessibleProjectIds(
          ctx.supabase,
          allProjIds,
          ctx.user.id,
        );
      }
      if (projectIds.length === 0) return emptyDashboard();

      const { data: interviews } = await ctx.supabase
        .from("interviews")
        .select("id, createdAt")
        .in("projectId", projectIds);
      const interviewIds = (interviews ?? []).map((i: { id: string }) => i.id);
      if (interviewIds.length === 0) return emptyDashboard();

      // Chunk the interview ids (long `in.(...)` lists overflow the request URL) and scan
      // in slices (PostgREST db-max-rows would otherwise cut the totals off silently).
      const ivChunks = chunkIds(interviewIds);
      let totalQuestions = 0;
      let totalMessages = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allSessions: any[] = [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const questionRows: any[] = [];
      for (const ids of ivChunks) {
        const [qCount, mCount, sRes, qRes] = await Promise.all([
          ctx.supabase.from("questions").select("id", { count: "exact", head: true }).in("interviewId", ids),
          // Total message count only (head), joined through sessions instead of listing session ids.
          ctx.supabase
            .from("messages")
            .select("id, session:sessions!inner(interviewId)", { count: "exact", head: true })
            .in("session.interviewId", ids),
          // List fields only — insights loaded later for completed rows (scores + recent).
          scanAll(
            () =>
              ctx.supabase
                .from("sessions")
                .select(
                  "id, interviewId, status, modeUsed, totalDurationSeconds, themes, createdAt, participantName, participantEmail, interviewBeganAt, lastActivityAt, startedAt, preflightStep, lastHeartbeatAt",
                )
                .in("interviewId", ids)
                .order("createdAt", { ascending: false })
                .order("id", { ascending: false }),
            50_000,
          ),
          scanAll(
            () =>
              ctx.supabase
                .from("questions")
                .select("id, type, createdAt")
                .in("interviewId", ids)
                .order("id", { ascending: true }),
            50_000,
          ),
        ]);
        totalQuestions += qCount.count ?? 0;
        totalMessages += mCount.count ?? 0;
        allSessions.push(...sRes.rows);
        questionRows.push(...qRes.rows);
      }

      // Summary numbers
      const totalSessions = allSessions.length;
      const completedSessions = allSessions.filter(
        (s) => s.status === "COMPLETED",
      ).length;
      const completionRate =
        totalSessions > 0
          ? Math.round((completedSessions / totalSessions) * 100)
          : 0;
      const totalDuration = allSessions.reduce(
        (sum, s) => sum + ((s.totalDurationSeconds as number) ?? 0),
        0,
      );
      const avgSessionDuration =
        totalSessions > 0 ? Math.round(totalDuration / totalSessions) : 0;
      const avgMessagesPerSession =
        totalSessions > 0
          ? Math.round((totalMessages / totalSessions) * 10) / 10
          : 0;

      // Daily time series (last 30 days)
      const now = new Date();
      const thirtyDaysAgo = new Date(now);
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);
      const dateMap: Record<
        string,
        {
          sessions: number;
          sessionMinutes: number;
          messages: number;
          interviews: number;
          questions: number;
        }
      > = {};
      for (
        let d = new Date(thirtyDaysAgo);
        d <= now;
        d.setDate(d.getDate() + 1)
      ) {
        dateMap[d.toISOString().slice(0, 10)] = {
          sessions: 0,
          sessionMinutes: 0,
          messages: 0,
          interviews: 0,
          questions: 0,
        };
      }
      for (const s of allSessions) {
        const day = (s.createdAt as string).slice(0, 10);
        if (dateMap[day]) {
          dateMap[day].sessions++;
          dateMap[day].sessionMinutes += Math.round(
            ((s.totalDurationSeconds as number) ?? 0) / 60,
          );
        }
      }
      // Approx daily messages from session share (avoids loading every message row).
      if (totalSessions > 0 && totalMessages > 0) {
        for (const day of Object.keys(dateMap)) {
          dateMap[day].messages = Math.round(
            (totalMessages * dateMap[day].sessions) / totalSessions,
          );
        }
      }
      for (const i of interviews ?? []) {
        const day = (i.createdAt as string).slice(0, 10);
        if (dateMap[day]) dateMap[day].interviews++;
      }
      for (const q of questionRows ?? []) {
        const day = (q.createdAt as string).slice(0, 10);
        if (dateMap[day]) dateMap[day].questions++;
      }
      const daily = Object.entries(dateMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, v]) => ({ date, ...v }));

      // Question type breakdown
      const questionTypeBreakdown = {
        OPEN_ENDED: 0,
        SINGLE_CHOICE: 0,
        MULTIPLE_CHOICE: 0,
        CODING: 0,
        WHITEBOARD: 0,
        RESEARCH: 0,
      };
      for (const q of questionRows ?? []) {
        const t = (q.type as string) ?? "OPEN_ENDED";
        if (t in questionTypeBreakdown)
          questionTypeBreakdown[t as keyof typeof questionTypeBreakdown]++;
      }

      // Status breakdown — same recruiter-facing buckets as /sessions filters
      const nowMs = Date.now();
      const statusBreakdown = emptyDashboardStatusBreakdown();
      let beganInterview = 0;
      for (const s of allSessions) {
        const bucket = dashboardSessionStatusBucket(
          {
            status: s.status as string | null,
            interviewBeganAt: s.interviewBeganAt as string | null,
            lastActivityAt: s.lastActivityAt as string | null,
            startedAt: s.startedAt as string | null,
            createdAt: s.createdAt as string | null,
            preflightStep: s.preflightStep as string | null,
            lastHeartbeatAt: s.lastHeartbeatAt as string | null,
          },
          nowMs,
        );
        statusBreakdown[bucket]++;
        if (
          bucket === "COMPLETED" ||
          bucket === "ABANDONED" ||
          bucket === "DISQUALIFIED" ||
          (bucket === "IN_PROGRESS" && Boolean(s.interviewBeganAt))
        ) {
          beganInterview++;
        }
      }

      // Top themes
      const themeCounts: Record<string, number> = {};
      for (const s of allSessions) {
        const themes = (s.themes as string[]) ?? [];
        for (const t of themes) {
          if (t) themeCounts[t] = (themeCounts[t] ?? 0) + 1;
        }
      }
      const topThemes = Object.entries(themeCounts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 8)
        .map(([theme, count]) => ({ theme, count }));

      // Insights for all completed (avg score) — recent list still capped at 5
      const completedSorted = [...allSessions]
        .filter((s) => s.status === "COMPLETED")
        .sort((a, b) => (b.createdAt as string).localeCompare(a.createdAt as string));
      const completedIds = completedSorted.map((s) => s.id as string);
      const recentIds = completedIds.slice(0, 5);
      const insightsById = new Map<string, unknown>();
      if (completedIds.length > 0) {
        // Score slices only (not the whole report), chunked so the id list fits the URL.
        for (const ids of chunkIds(completedIds)) {
          const { data: insightRows } = await ctx.supabase
            .from("sessions")
            .select("id, listQuestionEvals:insights->questionEvaluations, listCriteriaEvals:insights->criteriaEvaluations")
            .in("id", ids);
          for (const r of insightRows ?? []) insightsById.set(r.id as string, compactListInsights(r));
        }
      }
      let scoredSessions = 0;
      let scoreSum = 0;
      for (const id of completedIds) {
        const score = getSessionOverallScore(
          insightsById.get(id) as {
            questionEvaluations?: { score: number }[];
            criteriaEvaluations?: { score: number }[];
          } | null,
        );
        if (typeof score === "number" && score > 0) {
          scoredSessions++;
          scoreSum += score;
        }
      }
      const avgCandidateScore =
        scoredSessions > 0 ? Math.round((scoreSum / scoredSessions) * 10) / 10 : 0;

      const recentMsgCount = new Map<string, number>();
      if (recentIds.length > 0) {
        const { data: recentMsgs } = await ctx.supabase
          .from("messages")
          .select("sessionId")
          .in("sessionId", recentIds);
        for (const m of recentMsgs ?? []) {
          const sid = m.sessionId as string;
          recentMsgCount.set(sid, (recentMsgCount.get(sid) ?? 0) + 1);
        }
      }
      const recentSessions = recentIds.map((id) => {
        const s = allSessions.find((row) => row.id === id)!;
        const score = getSessionOverallScore(
          insightsById.get(id) as {
            questionEvaluations?: { score: number }[];
            criteriaEvaluations?: { score: number }[];
          } | null,
        );
        return {
          id: s.id,
          interviewId: s.interviewId as string,
          name:
            (s.participantName as string) ||
            (s.participantEmail as string) ||
            "Anonymous",
          status: s.status as string,
          duration: (s.totalDurationSeconds as number) ?? 0,
          messages: recentMsgCount.get(id) ?? 0,
          date: s.createdAt as string,
          score,
        };
      });

      return {
        totalInterviews: interviewIds.length,
        totalSessions,
        totalQuestions: totalQuestions ?? 0,
        totalDuration,
        totalMessages,
        completionRate,
        avgSessionDuration,
        avgMessagesPerSession,
        avgCandidateScore,
        scoredSessions,
        beganInterview,
        daily,
        questionTypeBreakdown,
        statusBreakdown,
        topThemes,
        recentSessions,
      };
    }),
});
