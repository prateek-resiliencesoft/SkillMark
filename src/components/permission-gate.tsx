"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOrgPermissions } from "@/hooks/use-org-permissions";
import { canOpenRoute } from "@/lib/permission-gates";
import type { Permission } from "@/lib/org-permissions";

export function NoAccess({ title = "You don't have access to this page" }: { title?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-24 text-center">
      <ShieldOff className="h-10 w-10 text-muted-foreground" />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">
        The organization owner hasn&apos;t given you this permission. Ask them to change your access in Settings → Access.
      </p>
      <Button asChild variant="outline" size="sm">
        <Link href="/sessions">Go to Sessions</Link>
      </Button>
    </div>
  );
}

/** Shows "no access" instead of a page the current user's permissions don't allow. */
export function RoutePermissionGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { ready, permissions } = useOrgPermissions();
  // Until permissions load, render the page (its data calls are permission-checked server-side).
  if (ready && !canOpenRoute(pathname, (p) => permissions.includes(p))) return <NoAccess />;
  return <>{children}</>;
}

/** Renders children only when the current user has `permission`. */
export function IfCan({ permission, children }: { permission: Permission; children: React.ReactNode }) {
  const { can } = useOrgPermissions();
  return can(permission, false) ? <>{children}</> : null;
}
