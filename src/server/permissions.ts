/**
 * Server-side permission checks. Resolves the caller's effective permissions in an org
 * (role preset, per-org preset customisation, optional member preset + overrides, project-role
 * elevation) and enforces them. Falls back to the plain role presets when migration 56 has
 * not been applied, so behaviour is unchanged until the owner customises anything.
 */
import { TRPCError } from "@trpc/server";
import {
  effectivePermissions,
  isPresetKey,
  PERMISSION_GROUPS,
  sanitizeOverrides,
  sanitizeRoleConfig,
  type OrgRole,
  type Permission,
  type PermissionSubject,
  type RolePermissionConfig,
} from "@/lib/org-permissions";
import type { Context } from "./context";

type Db = Context["supabase"];

export interface OrgAccessState {
  subject: PermissionSubject;
  config: RolePermissionConfig;
}

/** Loads the member row + org config. Null when the user is not a member. */
export async function loadOrgAccessState(db: Db, organizationId: string, userId: string): Promise<OrgAccessState | null> {
  const [{ data: member }, { data: org }] = await Promise.all([
    db.from("organization_members").select("*").eq("organizationId", organizationId).eq("userId", userId).maybeSingle(),
    db.from("organizations").select("*").eq("id", organizationId).maybeSingle(),
  ]);
  if (!member || !org) return null;
  const m = member as Record<string, unknown>;
  const o = org as Record<string, unknown>;
  return {
    subject: {
      role: m.role as OrgRole,
      isOwner: o.ownerId === userId,
      preset: isPresetKey(m.accessPreset) ? m.accessPreset : null,
      overrides: sanitizeOverrides(m.permissionOverrides),
    },
    config: sanitizeRoleConfig(o.rolePermissions),
  };
}

/** Effective permissions in an org (optionally lifted by a higher project role). Empty when not a member. */
export async function getPermissions(
  db: Db,
  organizationId: string,
  userId: string,
  projectRole?: OrgRole | null,
): Promise<Set<Permission>> {
  const state = await loadOrgAccessState(db, organizationId, userId);
  if (!state) return new Set();
  return effectivePermissions({ ...state.subject, projectRole: projectRole ?? null }, state.config);
}

const LABELS: Record<string, string> = Object.fromEntries(
  PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.key, p.label])),
);

export function permissionDeniedMessage(permission: Permission): string {
  return `You don't have permission to do this (${LABELS[permission] ?? permission}). Ask the organization owner for access.`;
}

/**
 * Throws FORBIDDEN unless the caller has `permission` in the org. `effectiveRole` is the
 * project-aware role the caller already resolved (higher of org and project role).
 */
export async function assertCan(
  db: Db,
  organizationId: string,
  userId: string,
  permission: Permission,
  effectiveRole?: OrgRole | null,
): Promise<void> {
  const perms = await getPermissions(db, organizationId, userId, effectiveRole ?? null);
  if (!perms.has(permission)) {
    throw new TRPCError({ code: "FORBIDDEN", message: permissionDeniedMessage(permission) });
  }
}

/** Non-throwing variant. */
export async function hasPermission(
  db: Db,
  organizationId: string,
  userId: string,
  permission: Permission,
  effectiveRole?: OrgRole | null,
): Promise<boolean> {
  return (await getPermissions(db, organizationId, userId, effectiveRole ?? null)).has(permission);
}

/** Org of a project (null when missing). */
export async function projectOrgId(db: Db, projectId: string): Promise<string | null> {
  const { data } = await db.from("projects").select("organizationId").eq("id", projectId).maybeSingle();
  return (data?.organizationId as string | undefined) ?? null;
}
