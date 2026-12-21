import { supabaseAdmin } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/auth";
import { cookies } from "next/headers";
import { PANEL_GUEST_COOKIE, panelGuestUser, verifyPanelGuestSession } from "@/lib/panel-guest-session";

export async function createContext() {
  let user = null;
  try {
    user = await getAuthUser();
  } catch {
    // Suppress auth errors (e.g., invalid cookies on public pages)
  }
  if (!user) {
    try {
      const guest = await verifyPanelGuestSession(cookies().get(PANEL_GUEST_COOKIE)?.value);
      if (guest) user = panelGuestUser(guest);
    } catch {
      // Ignore an expired or malformed guest cookie on public pages.
    }
  }
  return {
    user,
    supabase: supabaseAdmin,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
