import { checkRateLimit } from "@/lib/api-rate-limit";
import { clientIp } from "@/lib/client-ip";
import {
  DEFAULT_MAX_MOBILE_VIOLATIONS,
  FOCUS_TERMINATION_TYPES,
  MOBILE_PROCTOR_VIOLATION_TYPES,
  type MobileProctorViolationType,
} from "@/lib/mobile-proctor";
import { gateCandidateSession, isSessionId, rejectCrossSiteRequest } from "@/lib/session-access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";

const ALLOWED_TYPES = new Set<string>(MOBILE_PROCTOR_VIOLATION_TYPES);

/**
 * Immediate violation ingestion endpoint for `MOBILE_BROWSER_PROCTOR` mode.
 * Accepts `navigator.sendBeacon` and `fetch(..., { keepalive: true })` payloads
 * so tab/app switches and pagehide events are recorded even if the tab closes.
 */
export async function POST(req: Request) {
  try {
    const refused = rejectCrossSiteRequest(req, { json: true });
    if (refused) return refused;

    const ipLimited = checkRateLimit(`session:proctor-ip:${clientIp(req)}`, 300);
    if (ipLimited) return ipLimited;

    const body = await req.json().catch(() => null);
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
    const type = typeof body?.type === "string" ? body.type : "";
    if (!isSessionId(sessionId) || !ALLOWED_TYPES.has(type)) {
      return NextResponse.json({ error: "Invalid violation payload" }, { status: 400 });
    }

    const limited = checkRateLimit(`session:proctor:${sessionId}`, 60);
    if (limited) return limited;

    const gate = await gateCandidateSession(req, sessionId);
    if (!gate.ok) return gate.response;
    const { session } = gate;

    if (session.status === "DISQUALIFIED") {
      return NextResponse.json({ ok: true, disqualified: true });
    }
    if (session.status !== "IN_PROGRESS" || session.supersededAt) {
      return NextResponse.json({ ok: true, disqualified: false });
    }

    const { data: row } = await supabaseAdmin
      .from("sessions")
      .select("antiCheatingLog, preflightDevice")
      .eq("id", sessionId)
      .maybeSingle();

    const prevLog = Array.isArray(row?.antiCheatingLog) ? (row.antiCheatingLog as Record<string, unknown>[]) : [];
    const timestamp =
      typeof body?.timestamp === "number" && Number.isFinite(body.timestamp)
        ? body.timestamp
        : Date.now();
    const detail =
      typeof body?.detail === "string" && body.detail.trim()
        ? body.detail.trim().slice(0, 500)
        : type;

    const entry = {
      type,
      timestamp,
      detail,
      proctoringMode: "MOBILE_BROWSER_PROCTOR",
      ...(typeof body?.interviewId === "string" ? { interviewId: body.interviewId.slice(0, 64) } : {}),
      ...(typeof body?.candidateId === "string" ? { candidateId: body.candidateId.slice(0, 64) } : {}),
    };

    const nextLog = [...prevLog, entry];
    const focusViolations = nextLog.filter((item) =>
      FOCUS_TERMINATION_TYPES.has(String(item?.type ?? "") as MobileProctorViolationType),
    ).length;

    const maxViolations =
      typeof body?.maxViolations === "number" && Number.isFinite(body.maxViolations) && body.maxViolations >= 1 && body.maxViolations <= 10
        ? Math.round(body.maxViolations)
        : DEFAULT_MAX_MOBILE_VIOLATIONS;
    const disqualified = focusViolations >= maxViolations;

    const prevDevice =
      row?.preflightDevice && typeof row.preflightDevice === "object" && !Array.isArray(row.preflightDevice)
        ? (row.preflightDevice as Record<string, unknown>)
        : {};
    const nextDevice = { ...prevDevice, proctoringMode: "MOBILE_BROWSER_PROCTOR" };

    const nowIso = new Date().toISOString();
    await supabaseAdmin
      .from("sessions")
      .update({
        antiCheatingLog: nextLog,
        preflightDevice: nextDevice,
        lastActivityAt: nowIso,
        ...(disqualified
          ? {
              status: "DISQUALIFIED",
              completedAt: nowIso,
              endReason: "MOBILE_PROCTOR_LIMIT",
            }
          : {}),
      })
      .eq("id", sessionId)
      .eq("status", "IN_PROGRESS");

    return NextResponse.json({
      ok: true,
      count: focusViolations,
      maxViolations,
      disqualified,
    });
  } catch {
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
