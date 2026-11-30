import { z } from "zod";
import { assertCan } from "../permissions";
import { router, protectedProcedure } from "../trpc";
import { TRPCError } from "@trpc/server";
import { normalizeWhatsappPhone } from "@/lib/messaging/templates";
import { getOrgMembership, filterAccessibleProjectIds, hasProjectAccess } from "../trpc";

export const projectRouter = router({
  list: protectedProcedure
    .input(z.object({ organizationId: z.string() }))
    .query(async ({ ctx, input }) => {
      const membership = await getOrgMembership(
        ctx.supabase,
        input.organizationId,
        ctx.user.id,
      );
      if (!membership) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const { data: allProjects } = await ctx.supabase
        .from("projects")
        .select("*, interviews(id, sessions(id))")
        .eq("organizationId", input.organizationId)
        .order("createdAt", { ascending: true });

      const allProjIds = (allProjects ?? []).map((p) => p.id as string);
      const accessibleIds = await filterAccessibleProjectIds(
        ctx.supabase,
        allProjIds,
        ctx.user.id,
      );
      const accessibleSet = new Set(accessibleIds);
      const projects = (allProjects ?? []).filter((p) => accessibleSet.has(p.id));

      return projects.map((p) => {
        const interviews = (p.interviews ?? []) as { id: string; sessions: { id: string }[] }[];
        const sessionCount = interviews.reduce(
          (sum, iv) => sum + (iv.sessions?.length ?? 0),
          0,
        );
        return {
          ...p,
          _count: {
            interviews: interviews.length,
            sessions: sessionCount,
          },
          interviews: undefined,
        };
      });
    }),

  getById: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const { data: project } = await ctx.supabase
        .from("projects")
        .select("*, interviews(id)")
        .eq("id", input.id)
        .single();

      if (!project) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const membership = await getOrgMembership(
        ctx.supabase,
        project.organizationId,
        ctx.user.id,
      );
      if (!membership) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (!(await hasProjectAccess(ctx.supabase, input.id, ctx.user.id))) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      return {
        ...project,
        role: membership.role,
        _count: {
          interviews: (project.interviews as { id: string }[])?.length ?? 0,
        },
        interviews: undefined,
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        organizationId: z.string(),
        name: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const membership = await getOrgMembership(
        ctx.supabase,
        input.organizationId,
        ctx.user.id,
        { write: true },
      );
      if (!membership) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await assertCan(ctx.supabase, input.organizationId, ctx.user.id, "projects.manage", membership.role);

      const { assertQuota } = await import("../quotas");
      await assertQuota(ctx.supabase, input.organizationId, "projects", 1);

      const { data: project, error } = await ctx.supabase
        .from("projects")
        .insert({
          organizationId: input.organizationId,
          name: input.name,
          description: input.description,
          createdBy: ctx.user.id,
        })
        .select()
        .single();

      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      return project;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        supportPhone: z
          .string()
          .trim()
          .max(30)
          .refine((v) => v === "" || normalizeWhatsappPhone(v) !== null, "Enter a valid phone number, e.g. +919876543210")
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data: project } = await ctx.supabase
        .from("projects")
        .select("organizationId")
        .eq("id", input.id)
        .single();

      if (!project) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const membership = await getOrgMembership(
        ctx.supabase,
        project.organizationId,
        ctx.user.id,
        { write: true },
      );
      if (!membership) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await assertCan(ctx.supabase, project.organizationId, ctx.user.id, "projects.manage", membership.role);

      const { id, supportPhone, ...rest } = input;
      const data = {
        ...rest,
        ...(supportPhone !== undefined ? { supportPhone: supportPhone ? normalizeWhatsappPhone(supportPhone) : null } : {}),
      };
      const { data: updated, error } = await ctx.supabase
        .from("projects")
        .update(data)
        .eq("id", id)
        .select()
        .single();

      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error.message,
        });
      }

      return updated;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { data: project } = await ctx.supabase
        .from("projects")
        .select("organizationId")
        .eq("id", input.id)
        .single();

      if (!project) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const membership = await getOrgMembership(
        ctx.supabase,
        project.organizationId,
        ctx.user.id,
        { write: true },
      );
      if (!membership) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await assertCan(ctx.supabase, project.organizationId, ctx.user.id, "projects.manage", membership.role);

      // interviews.projectId is ON DELETE SET NULL: delete them first (cascading
      // questions, sessions, candidates, messages) so nothing is left orphaned.
      const { error: ivError } = await ctx.supabase
        .from("interviews")
        .delete()
        .eq("projectId", input.id);
      if (ivError) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: ivError.message });
      }

      await ctx.supabase.from("projects").delete().eq("id", input.id);

      return { success: true };
    }),
});
