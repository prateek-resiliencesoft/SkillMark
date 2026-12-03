import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/server/tenant";

export type AdminAuthUser = NonNullable<Awaited<ReturnType<typeof getAuthUser>>>;

export type AdminAuthResult =
  | { ok: true; user: AdminAuthUser }
  | { ok: false; response: NextResponse };

/**
 * Pure authorization check helper (also unit-tested directly).
 * Returns 401 when unauthenticated, 403 when authenticated but not superadmin.
 */
export function evaluateAdminAccess(
  user: { id: string; email?: string } | null | undefined,
  isPlatformAdmin: boolean,
): { allowed: true } | { allowed: false; status: 401 | 403; error: string } {
  if (!user || !user.id) {
    return { allowed: false, status: 401, error: "Unauthorized" };
  }
  if (!isPlatformAdmin) {
    return { allowed: false, status: 403, error: "Forbidden" };
  }
  return { allowed: true };
}

/**
 * Verify that the incoming Next.js request carries a valid session cookie
 * belonging to a platform superadmin (`profiles.role === 'ADMIN'`).
 */
export async function requireAdminApiAuth(): Promise<AdminAuthResult> {
  const user = await getAuthUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  try {
    await requirePlatformAdmin(supabaseAdmin, user.id);
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  return { ok: true, user };
}
