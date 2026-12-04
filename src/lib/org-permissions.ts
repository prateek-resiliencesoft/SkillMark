/**
 * Organization access control: a fixed permission catalogue, role presets and the rules for
 * who may change them. Pure (shared by server and UI); the server resolves and enforces it in
 * src/server/permissions.ts.
 *
 * Backwards compatible: with nothing customised, each role's preset grants exactly what the
 * old role hierarchy allowed (VIEWER read-only, MEMBER day-to-day work, ADMIN settings/members,
 * OWNER everything).
 */

export type OrgRole = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";

export const PERMISSION_GROUPS = [
  {
    id: "interviews",
    label: "Interviews",
    permissions: [
      { key: "interviews.view", label: "View interviews", description: "See interviews and their questions." },
      { key: "interviews.create", label: "Create interviews", description: "Create, duplicate or start interviews from a template." },
      { key: "interviews.edit", label: "Edit own interviews", description: "Change, publish and preview interviews they created, and their questions." },
      { key: "interviews.edit_any", label: "Edit anyone's interviews", description: "Change interviews created by other people." },
      { key: "interviews.delete", label: "Delete interviews", description: "Delete interviews (their own, or anyone's with \"Edit anyone's interviews\")." },
      { key: "questions.manage", label: "Manage question bank", description: "Add, edit and remove question bank sections and items." },
    ],
  },
  {
    id: "batches",
    label: "Batches & candidates",
    permissions: [
      { key: "batches.view", label: "View batches", description: "See batches and their candidates." },
      { key: "batches.manage", label: "Manage batches", description: "Create batches, add resumes, generate candidate interviews, send invites and follow-ups." },
      { key: "batches.delete", label: "Delete batches", description: "Delete whole batches." },
      { key: "candidates.manage", label: "Manage candidates", description: "Add or edit candidates, resend links, extend expiry, send follow-ups." },
      { key: "candidates.delete", label: "Remove candidates", description: "Remove candidates from an interview or batch." },
    ],
  },
  {
    id: "sessions",
    label: "Sessions & decisions",
    permissions: [
      { key: "sessions.view", label: "Monitor sessions", description: "See all interview sessions, statuses, scores and reports." },
      { key: "sessions.delete", label: "Delete / archive sessions", description: "Archive or delete interview sessions." },
      { key: "decisions.manage", label: "Pass / fail decisions", description: "Approve, reject or put aside candidates after Round 1, and flag doubtful sessions." },
      { key: "round2.manage", label: "Manage next rounds", description: "Add, schedule, reschedule and run next rounds (live panel or AI) after Round 1." },
      { key: "reports.customize", label: "Customise report template", description: "Change the organization's PDF report template." },
    ],
  },
  {
    id: "organization",
    label: "Organization",
    permissions: [
      { key: "projects.manage", label: "Manage projects", description: "Create, rename and delete projects." },
      { key: "members.manage", label: "Manage members", description: "Invite and remove members, change their roles and project access." },
      { key: "settings.manage", label: "Organization settings", description: "Change organization settings, report template and integrations." },
      { key: "ai_keys.manage", label: "AI keys & API keys", description: "Manage AI provider keys, AI settings and API keys." },
      { key: "data.export", label: "Export organization data", description: "Download a full export of the organization's data." },
      { key: "billing.manage", label: "Billing", description: "Change plan and payment details." },
    ],
  },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]["permissions"][number]["key"];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key));
const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);

export function isPermission(v: unknown): v is Permission {
  return typeof v === "string" && PERMISSION_SET.has(v);
}

/** Presets. Role presets match the old role hierarchy; BATCH_OPERATOR is an extra preset for MEMBERs. */
export type PresetKey = OrgRole | "BATCH_OPERATOR";

const VIEWER_DEFAULT: Permission[] = ["interviews.view", "batches.view", "sessions.view"];
const MEMBER_DEFAULT: Permission[] = [
  ...VIEWER_DEFAULT,
  "interviews.create",
  "interviews.edit",
  "interviews.delete",
  "questions.manage",
  "batches.manage",
  "candidates.manage",
  "candidates.delete",
  "sessions.delete",
  "decisions.manage",
  "round2.manage",
  "reports.customize",
];
const ADMIN_DEFAULT: Permission[] = [
  ...MEMBER_DEFAULT,
  "interviews.edit_any",
  "batches.delete",
  "projects.manage",
  "members.manage",
  "settings.manage",
  "ai_keys.manage",
  "data.export",
];

export const DEFAULT_PRESETS: Record<PresetKey, readonly Permission[]> = {
  OWNER: ALL_PERMISSIONS,
  ADMIN: ADMIN_DEFAULT,
  MEMBER: MEMBER_DEFAULT,
  VIEWER: VIEWER_DEFAULT,
  BATCH_OPERATOR: [
    "interviews.view",
    "interviews.create",
    "interviews.edit",
    "questions.manage",
    "batches.view",
    "batches.manage",
    "candidates.manage",
    "sessions.view",
  ],
};

export const PRESET_INFO: Record<PresetKey, { label: string; description: string; baseRole: OrgRole }> = {
  OWNER: { label: "Owner", description: "Everything, including billing and access control. Cannot be changed.", baseRole: "OWNER" },
  ADMIN: { label: "Admin", description: "Runs the organization: settings, members, AI keys and all interview work.", baseRole: "ADMIN" },
  MEMBER: { label: "Member", description: "Day-to-day interview work, decisions and Round 2.", baseRole: "MEMBER" },
  VIEWER: { label: "Viewer", description: "Read-only: interviews, batches and sessions.", baseRole: "VIEWER" },
  BATCH_OPERATOR: {
    label: "Recruiter / Batch operator",
    description: "Adds resumes to batches, creates interviews for them and monitors all sessions. No decisions, deletes or settings.",
    baseRole: "MEMBER",
  },
};

export const PRESET_KEYS = Object.keys(DEFAULT_PRESETS) as PresetKey[];
export const ASSIGNABLE_PRESETS: PresetKey[] = ["ADMIN", "MEMBER", "VIEWER", "BATCH_OPERATOR"];

export function isPresetKey(v: unknown): v is PresetKey {
  return typeof v === "string" && (PRESET_KEYS as string[]).includes(v);
}

/** Per-org preset customisations ({ MEMBER: [...] }); unknown keys/permissions are dropped, OWNER is never customisable. */
export type RolePermissionConfig = Partial<Record<PresetKey, Permission[]>>;
export interface MemberOverrides {
  grant?: Permission[];
  revoke?: Permission[];
}

export function sanitizeRoleConfig(raw: unknown): RolePermissionConfig {
  const out: RolePermissionConfig = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isPresetKey(k) || k === "OWNER" || !Array.isArray(v)) continue;
    out[k] = Array.from(new Set(v.filter(isPermission)));
  }
  return out;
}

export function sanitizeOverrides(raw: unknown): MemberOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as { grant?: unknown; revoke?: unknown };
  const list = (v: unknown) => (Array.isArray(v) ? Array.from(new Set(v.filter(isPermission))) : []);
  const grant = list(r.grant);
  const revoke = list(r.revoke).filter((p) => !grant.includes(p));
  return { ...(grant.length ? { grant } : {}), ...(revoke.length ? { revoke } : {}) };
}

export function presetPermissions(key: PresetKey, config: RolePermissionConfig = {}): Set<Permission> {
  if (key === "OWNER") return new Set(ALL_PERMISSIONS);
  return new Set(config[key] ?? DEFAULT_PRESETS[key]);
}

const RANK: Record<OrgRole, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };

export interface PermissionSubject {
  /** Org role. */
  role: OrgRole;
  /** True for the organization owner (organizations.ownerId) even if the member row says otherwise. */
  isOwner?: boolean;
  /** Optional preset replacing the role preset (e.g. BATCH_OPERATOR). */
  preset?: PresetKey | null;
  overrides?: MemberOverrides | null;
  /** Project role when it is higher than the org role (project-level elevation, as before). */
  projectRole?: OrgRole | null;
}

/** Effective permissions: preset (or role preset) + project elevation + member overrides. Owner = all. */
export function effectivePermissions(subject: PermissionSubject, config: RolePermissionConfig = {}): Set<Permission> {
  if (subject.isOwner || subject.role === "OWNER") return new Set(ALL_PERMISSIONS);
  const base = subject.preset && subject.preset !== "OWNER" ? subject.preset : subject.role;
  const perms = presetPermissions(base, config);
  if (subject.projectRole && RANK[subject.projectRole] > RANK[subject.role]) {
    // Same as before: a higher project role lifts the user to that role's preset in the project.
    for (const p of presetPermissions(subject.projectRole, config)) perms.add(p);
  }
  const o = sanitizeOverrides(subject.overrides);
  for (const p of o.grant ?? []) perms.add(p);
  for (const p of o.revoke ?? []) perms.delete(p);
  return perms;
}

export function can(subject: PermissionSubject, permission: Permission, config: RolePermissionConfig = {}): boolean {
  return effectivePermissions(subject, config).has(permission);
}

/* ---------------- Who may change access ---------------- */

export interface AccessActor {
  role: OrgRole;
  isOwner?: boolean;
}

/** Only the organization owner edits presets and per-member permissions. */
export function canEditAccess(actor: AccessActor): boolean {
  return !!actor.isOwner || actor.role === "OWNER";
}

/**
 * Why an access change is not allowed, or null when it is.
 * Rules: only the owner changes access; the owner's own access is fixed; presets can't be set
 * to OWNER; a member's role can't be raised to OWNER through this path.
 */
export function accessChangeError(
  actor: AccessActor,
  target: { role: OrgRole; isOwner?: boolean } | null,
  change: { preset?: PresetKey | null; role?: OrgRole },
): string | null {
  if (!canEditAccess(actor)) return "Only the organization owner can change access.";
  if (target && (target.isOwner || target.role === "OWNER")) return "The owner's access cannot be changed.";
  if (change.preset === "OWNER" || change.role === "OWNER") return "Ownership cannot be granted here.";
  return null;
}

/**
 * Guard for people who manage members but are not the owner (Admins, or anyone the owner gave
 * "Manage members"): they can't hand out a role above their own, touch someone ranked above
 * them, or change their own role / project access.
 */
export function memberChangeError(
  caller: { role: OrgRole; isOwner?: boolean },
  change: { targetRole?: OrgRole | null; newRole?: OrgRole | null; self?: boolean },
): string | null {
  if (caller.isOwner || caller.role === "OWNER") return null;
  if (change.self) return "You can't change your own access. Ask the owner.";
  if (change.newRole && RANK[change.newRole] > RANK[caller.role]) return "You can't give a role higher than your own.";
  if (change.targetRole && RANK[change.targetRole] > RANK[caller.role]) return "You can't change someone with a higher role than yours.";
  return null;
}
