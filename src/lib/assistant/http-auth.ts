import "server-only";
import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { checkRateLimit } from "@/lib/api-rate-limit";
import { resolveAssistantCaller } from "./tool-executor";
import type { AssistantAudience, AssistantCallerContext } from "./types";
import type { SessionUser } from "@/lib/auth-session";

export type AuthorizedAssistantContext = {
  user: SessionUser;
  caller: AssistantCallerContext;
};

export async function authorizeAssistantRequest(
  req: Request,
  opts?: { orgId?: string | null; audience?: AssistantAudience; rateMax?: number },
): Promise<AuthorizedAssistantContext | NextResponse> {
  const user = await getAuthUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const audience: AssistantAudience = opts?.audience === "admin" ? "admin" : "org";
  const limited = checkRateLimit(`assistant:${user.id}`, opts?.rateMax ?? 40, 60_000);
  if (limited) {
    return new NextResponse(limited.body, {
      status: limited.status,
      headers: limited.headers,
    });
  }

  try {
    const caller = await resolveAssistantCaller(user, opts?.orgId, audience);
    return { user, caller };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Forbidden";
    const status = (err as { code?: string })?.code === "FORBIDDEN" ? 403 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export function assistantAudienceFromQuery(urlOrBodyVal: unknown): AssistantAudience {
  return urlOrBodyVal === "admin" ? "admin" : "org";
}
