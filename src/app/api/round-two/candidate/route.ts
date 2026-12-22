import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/api-rate-limit";
import { clientIp } from "@/lib/client-ip";
import { sanitizeDeviceInfo } from "@/lib/device-info";
import { ensureRoom, liveKitConfig, listRoomIdentities, mintRoomToken, sendToIdentities } from "@/lib/livekit";
import { DATA_TOPICS, USER_IDENTITY_PREFIX, candidateIdentity } from "@/lib/round-two/types";
import { rejectCrossSiteRequest } from "@/lib/session-access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hashRoundToken } from "@/server/round-two/access";
import { candidateAccessMessage, candidateRoundAccess } from "@/lib/round-two/candidate-access";

export const dynamic = "force-dynamic";

async function loadByToken(token: string | null) {
  if (!token || token.length < 10 || token.length > 200) return null;
  const { data } = await supabaseAdmin
    .from("round_two_interviews")
    .select('id, title, status, "scheduledAt", "durationMin", "livekitRoom", "candidateAdmittedAt", "organizationId", "candidateFeedbackAt", "boardState", candidate:candidates!inner(name)')
    .eq("candidateTokenHash", hashRoundToken(token))
    .maybeSingle();
  if (!data) return null;
  const { data: roundLink } = await supabaseAdmin
    .from("candidate_rounds")
    .select('"roundNumber"')
    .eq("roundTwoId", data.id)
    .maybeSingle();
  return {
    ...data,
    roundNumber: Number(roundLink?.roundNumber ?? 2),
  };
}

/** Candidate pre-join info (no login). */
export async function GET(req: Request) {
  const limited = checkRateLimit(`r2:cand:info:${clientIp(req)}`, 60);
  if (limited) return limited;
  const round = await loadByToken(new URL(req.url).searchParams.get("token"));
  if (!round || round.status === "draft") return NextResponse.json({ error: "This interview link is not valid" }, { status: 404 });
  const { data: org } = await supabaseAdmin.from("organizations").select("name").eq("id", round.organizationId).maybeSingle();
  const now = Date.now();
  const boardState = round.boardState && typeof round.boardState === "object" ? round.boardState as Record<string, unknown> : {};
  return NextResponse.json({
    title: round.title,
    status: round.status,
    scheduledAt: round.scheduledAt,
    durationMin: round.durationMin,
    candidateName: (round.candidate as unknown as { name: string }).name,
    organizationName: (org?.name as string | undefined) ?? "",
    roundNumber: round.roundNumber,
    availableFeatures: ["video", "panel", ...(boardState.coding ? ["coding"] : []), ...(boardState.whiteboard ? ["whiteboard"] : [])],
    videoReady: !!liveKitConfig(),
    feedbackGiven: !!round.candidateFeedbackAt,
    // Server clock + access decision: the waiting room counts down against serverNow, not the device clock.
    serverNow: new Date(now).toISOString(),
    access: candidateRoundAccess({ status: round.status as string, scheduledAt: (round.scheduledAt as string | null) ?? null, durationMin: (round.durationMin as number | null) ?? null }, now),
  }, { headers: { "Cache-Control": "no-store" } });
}

const JoinBody = z.object({
  token: z.string().min(10).max(200),
  consent: z.literal(true),
  device: z.record(z.string(), z.unknown()).optional(),
});

/** Candidate join: records consent, returns a lobby token until the host admits them. */
export async function POST(req: Request) {
  const refused = rejectCrossSiteRequest(req, { json: true });
  if (refused) return refused;
  const limited = checkRateLimit(`r2:cand:join:${clientIp(req)}`, 20);
  if (limited) return limited;
  const parsed = JoinBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Please accept the recording notice to continue" }, { status: 400 });
  const round = await loadByToken(parsed.data.token);
  if (!round) return NextResponse.json({ error: "This interview link is not valid" }, { status: 404 });
  // Enforced here (not only by the page): before the scheduled time no room token is issued,
  // so a refresh, a reopened link or a direct API call cannot get into the room early.
  const now = Date.now();
  const access = candidateRoundAccess({ status: round.status as string, scheduledAt: (round.scheduledAt as string | null) ?? null, durationMin: (round.durationMin as number | null) ?? null }, now);
  if (access.state !== "open") {
    return NextResponse.json(
      {
        error: candidateAccessMessage(access.state),
        code: access.state === "waiting" ? "NOT_STARTED" : access.state.toUpperCase(),
        access,
        serverNow: new Date(now).toISOString(),
      },
      { status: access.state === "invalid" ? 404 : 409 },
    );
  }
  const cfg = liveKitConfig();
  if (!cfg) return NextResponse.json({ error: "Video is not available right now" }, { status: 503 });

  await supabaseAdmin
    .from("round_two_interviews")
    .update({ candidateConsentAt: new Date().toISOString() })
    .eq("id", round.id)
    .is("candidateConsentAt", null);
  if (parsed.data.device) {
    const cleanDevice = sanitizeDeviceInfo(parsed.data.device);
    if (Object.keys(cleanDevice).length > 0) {
      // Best-effort: tolerate unmigrated DB (migration 57 not yet applied) so join never fails.
      await supabaseAdmin
        .from("round_two_interviews")
        .update({ candidateDevice: cleanDevice })
        .eq("id", round.id);
    }
  }
  await ensureRoom(round.livekitRoom as string);
  const admitted = !!round.candidateAdmittedAt && round.status === "live";
  const name = (round.candidate as unknown as { name: string }).name || "Candidate";
  const token = await mintRoomToken({
    room: round.livekitRoom as string,
    identity: candidateIdentity(round.id as string),
    name,
    kind: admitted ? "candidate" : "candidate_lobby",
    metadata: { role: "candidate" },
    ttlSeconds: 60 * 60 * 4,
  });
  if (!admitted) {
    const panel = (await listRoomIdentities(round.livekitRoom as string)).filter((i) => i.startsWith(USER_IDENTITY_PREFIX));
    await sendToIdentities(round.livekitRoom as string, panel, DATA_TOPICS.admit, { roundTwoId: round.id });
  }
  return NextResponse.json({ url: cfg.publicUrl, token, admitted });
}
