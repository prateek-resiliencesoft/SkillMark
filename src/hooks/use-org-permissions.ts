"use client";

import { useCallback } from "react";
import { trpc } from "@/lib/trpc/client";
import { useOrg } from "@/components/org-provider";
import type { Permission } from "@/lib/org-permissions";

/**
 * The current user's permissions in the active organization, for hiding/disabling UI.
 * The server always enforces the same permissions; while loading, `can` falls back to the
 * old role rule passed in (or true) so buttons don't flicker.
 */
export function useOrgPermissions(organizationId?: string | null) {
  const { currentOrg } = useOrg();
  const orgId = organizationId ?? currentOrg?.id ?? "";
  const q = trpc.access.myPermissions.useQuery(
    { organizationId: orgId },
    { enabled: !!orgId, staleTime: 60_000 },
  );
  const perms = q.data?.permissions;
  const can = useCallback(
    (permission: Permission, fallback = true) => (perms ? perms.includes(permission) : fallback),
    [perms],
  );
  return { can, isOwner: q.data?.isOwner ?? false, isLoading: q.isLoading, ready: !!perms, permissions: perms ?? [] };
}
