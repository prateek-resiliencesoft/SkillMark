/**
 * Which permission a dashboard page or nav entry needs (pure, unit-tested). Used to hide
 * navigation and show a "no access" state on direct URL visits; the server enforces the same
 * permissions on every action.
 */
import type { Permission } from "@/lib/org-permissions";

/** First match wins. `null` = always visible; an array = any of them. */
const ROUTE_RULES: { match: RegExp; permission: Permission | Permission[] | null }[] = [
  { match: /^\/settings\/access(\/|$)/, permission: null },
  { match: /^\/settings\/members(\/|$)/, permission: "members.manage" },
  { match: /^\/settings\/(ai|api-keys)(\/|$)/, permission: "ai_keys.manage" },
  { match: /^\/settings\/?$/, permission: "settings.manage" },
  { match: /^\/developers(\/|$)/, permission: "ai_keys.manage" },
  { match: /^\/integrations\/forms(\/|$)/, permission: "interviews.create" },
  { match: /^\/integrations(\/|$)/, permission: "settings.manage" },
  { match: /^\/round-two(\/|$)/, permission: "round2.manage" },
  { match: /^\/questions(\/|$)/, permission: "questions.manage" },
  // New interview, or a new batch (bulk CV tab) for people who only manage batches.
  { match: /^\/interviews\/new(\/|$)/, permission: ["interviews.create", "batches.manage"] },
  { match: /^\/interviews\/[^/]+\/edit(\/|$)/, permission: "interviews.edit" },
  { match: /^\/interviews\/[^/]+\/(results|sessions)(\/|$)/, permission: "sessions.view" },
  { match: /^\/interviews(\/|$)/, permission: "interviews.view" },
  { match: /^\/batches(\/|$)/, permission: "batches.view" },
  { match: /^\/sessions(\/|$)/, permission: "sessions.view" },
  { match: /^\/projects(\/|$)/, permission: "projects.manage" },
];

export function routePermission(pathname: string): Permission | Permission[] | null {
  const path = (pathname.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  for (const rule of ROUTE_RULES) if (rule.match.test(path)) return rule.permission;
  return null;
}

/** True when the user may open `pathname`. `can` is the current user's permission check. */
export function canOpenRoute(pathname: string, can: (p: Permission) => boolean): boolean {
  const perm = routePermission(pathname);
  if (perm === null) return true;
  return Array.isArray(perm) ? perm.some((p) => can(p)) : can(perm);
}

/** Keep only nav items the user may open. */
export function visibleNav<T extends { href: string }>(items: T[], can: (p: Permission) => boolean): T[] {
  return items.filter((item) => canOpenRoute(item.href, can));
}
