/**
 * Organization access control: what each member can see and do.
 * Everyone can read their own permissions (used to hide/disable UI); only the owner can
 * read the full access configuration or change presets / per-member access.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  accessChangeError,
  ALL_PERMISSIONS,
  ASSIGNABLE_PRESETS,
  canEditAccess,
  DEFAULT_PRESETS,
  effectivePermissions,
  isPermission,
  isPresetKey,
  PERMISSION_GROUPS,
  PRESET_INFO,
  presetPermissions,
  sanitizeOverrides,
  sanitizeRoleConfig,
  type OrgRole,
  type Permission,
  type PresetKey,
} from "@/lib/org-permissions";
import { loadOrgAccessState } from "../permissions";
import { requireOrgAccess } from "../tenant";
import { protectedProcedure, router } from "../trpc";
import type { Context } from "../context";

type Db = Context["supabase"];

const permissionSchema = z.string().refine(isPermission, "Unknown permission");
const assignablePresetSchema = z.enum(["ADMIN", "MEMBER", "VIEWER", "BATCH_OPERATOR"]);

const MIGRATION_HINT =
  "Access control needs database migration 56-org-permissions.sql. Apply it and reload PostgREST, then try again.";

function isMissingColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST204" || error.code === "42703" || /rolePermissions|accessPreset|permissionOverrides/.test(error.message ?? "");
}

async function requireOwner(db: Db, organizationId: string, userId: string) {
  await requireOrgAccess(db, organizationId, userId, { minRole: "VIEWER" });
  const state = await loadOrgAccessState(db, organizationId, userId);
  if (!state || !canEditAccess(state.subject)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only the organization owner can manage access." });
  }
  return state;
}

export const accessRouter = router({
  /** The caller's effective permissions in an org (for hiding/disabling UI). */
  myPermissions: protectedProcedure
    .input(z.object({ organizationId: z.string() }))
    .query(async ({ ctx, input }) => {
      const state = await loadOrgAccessState(ctx.supabase, input.organizationId, ctx.user.id);
      if (!state) return { permissions: [] as Permission[], isOwner: false, role: null as OrgRole | null, preset: null as PresetKey | null };
      const perms = effectivePermissions(state.subject, state.config);
      return {
        permissions: ALL_PERMISSIONS.filter((p) => perms.has(p)),
        isOwner: canEditAccess(state.subject),
        role: state.subject.role,
        preset: state.subject.preset ?? null,
      };
    }),

  /** Owner only: catalogue, presets (defaults + this org's customisation) and every member's access. */
  getConfig: protectedProcedure
    .input(z.object({ organizationId: z.string() }))
    .query(async ({ ctx, input }) => {
      const state = await requireOwner(ctx.supabase, input.organizationId, ctx.user.id);
      const [{ data: members, error }, { data: org }] = await Promise.all([
        ctx.supabase.from("organization_members").select("*").eq("organizationId", input.organizationId).order("joinedAt", { ascending: true }),
        ctx.supabase.from("organizations").select("*").eq("id", input.organizationId).maybeSingle(),
      ]);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      const orgRow = (org ?? {}) as Record<string, unknown>;
      const migrationApplied = "rolePermissions" in orgRow;
      const rows = (members ?? []) as Record<string, unknown>[];
      const userIds = rows.map((m) => m.userId as string);
      const { data: profiles } = userIds.length
        ? await ctx.supabase.from("profiles").select("id, email, name").in("id", userIds)
        : { data: [] as { id: string; email: string; name: string | null }[] };
      const profileMap = new Map((profiles ?? []).map((p) => [p.id as string, p]));
      const ownerId = orgRow.ownerId as string | undefined;

      return {
        migrationApplied,
        groups: PERMISSION_GROUPS,
        presets: ASSIGNABLE_PRESETS.map((key) => ({
          key,
          ...PRESET_INFO[key],
          defaults: [...DEFAULT_PRESETS[key]],
          permissions: ALL_PERMISSIONS.filter((p) => presetPermissions(key, state.config).has(p)),
          customised: Boolean(state.config[key]),
        })),
        members: rows.map((m) => {
          const role = m.role as OrgRole;
          const isOwner = ownerId === m.userId || role === "OWNER";
          const preset = isPresetKey(m.accessPreset) ? m.accessPreset : null;
          const overrides = sanitizeOverrides(m.permissionOverrides);
          const effective = effectivePermissions({ role, isOwner, preset, overrides }, state.config);
          const profile = profileMap.get(m.userId as string) as { email?: string; name?: string | null } | undefined;
          return {
            userId: m.userId as string,
            role,
            isOwner,
            isYou: m.userId === ctx.user.id,
            preset,
            overrides,
            effective: ALL_PERMISSIONS.filter((p) => effective.has(p)),
            email: profile?.email ?? null,
            name: profile?.name ?? null,
          };
        }),
      };
    }),

  /** Owner only: change what a preset (Admin / Member / Viewer / Batch operator) allows in this org. `null` resets to default. */
  updatePreset: protectedProcedure
    .input(
      z.object({
        organizationId: z.string(),
        preset: assignablePresetSchema,
        permissions: z.array(permissionSchema).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const state = await requireOwner(ctx.supabase, input.organizationId, ctx.user.id);
      const err = accessChangeError(state.subject, null, { preset: input.preset });
      if (err) throw new TRPCError({ code: "FORBIDDEN", message: err });
      const next = { ...state.config } as Record<string, Permission[]>;
      if (input.permissions === null) delete next[input.preset];
      else next[input.preset] = [...new Set(input.permissions as Permission[])];
      const { error } = await ctx.supabase
        .from("organizations")
        .update({ rolePermissions: sanitizeRoleConfig(next) })
        .eq("id", input.organizationId);
      if (error) {
        throw new TRPCError({
          code: isMissingColumn(error) ? "PRECONDITION_FAILED" : "INTERNAL_SERVER_ERROR",
          message: isMissingColumn(error) ? MIGRATION_HINT : error.message,
        });
      }
      return { success: true };
    }),

  /**
   * Owner only: set a member's access preset (also aligns their role with the preset's base role)
   * and optional per-member grants / revokes on top of it.
   */
  updateMember: protectedProcedure
    .input(
      z.object({
        organizationId: z.string(),
        userId: z.string(),
        preset: assignablePresetSchema,
        overrides: z
          .object({ grant: z.array(permissionSchema).default([]), revoke: z.array(permissionSchema).default([]) })
          .default({ grant: [], revoke: [] }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const state = await requireOwner(ctx.supabase, input.organizationId, ctx.user.id);
      const target = await loadOrgAccessState(ctx.supabase, input.organizationId, input.userId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Member not found" });
      const err = accessChangeError(state.subject, target.subject, { preset: input.preset, role: PRESET_INFO[input.preset].baseRole });
      if (err) throw new TRPCError({ code: "FORBIDDEN", message: err });

      const role = PRESET_INFO[input.preset].baseRole;
      const isPlainRole = input.preset === role;
      const overrides = sanitizeOverrides(input.overrides);
      const { error } = await ctx.supabase
        .from("organization_members")
        .update({
          role,
          accessPreset: isPlainRole ? null : input.preset,
          permissionOverrides: overrides,
        })
        .eq("organizationId", input.organizationId)
        .eq("userId", input.userId);
      if (error) {
        throw new TRPCError({
          code: isMissingColumn(error) ? "PRECONDITION_FAILED" : "INTERNAL_SERVER_ERROR",
          message: isMissingColumn(error) ? MIGRATION_HINT : error.message,
        });
      }
      return { success: true };
    }),
});
