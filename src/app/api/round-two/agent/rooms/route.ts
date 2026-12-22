import { NextResponse } from "next/server";
import { liveKitConfig, mintRoomToken } from "@/lib/livekit";
import { createLogger } from "@/lib/logger";
import { agentIdentity } from "@/lib/round-two/types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isAgentRequest } from "@/server/round-two/agent-auth";
import { markAgentPoll } from "@/server/round-two/agent-seen";
import { roundTwoSttLanguages } from "@/server/round-two/media";
import { resolveRoundTwoStt } from "@/server/round-two/stt";

export const dynamic = "force-dynamic";
/**
 * Never cache this route's database reads. Next 14's data cache stored the
 * PostgREST GET for "live rooms" (empty at the first idle poll) with a 1-year
 * revalidate even under force-dynamic, so the agent was told "no live rooms"
 * forever and never joined a round 2 call.
 */
export const fetchCache = "force-no-store";
export const revalidate = 0;

const log = createLogger("api/round-two/agent/rooms");

/**
 * Live rooms the transcription agent should be in, each with a hidden subscribe-only token
 * and the org's ordered speech-to-text endpoints (Settings → AI → Round 2 transcript).
 */
export async function GET(req: Request) {
  if (!isAgentRequest(req)) {
    log.warn("rejected: bad or missing ROUND2_AGENT_SECRET bearer");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!liveKitConfig()) {
    log.warn("liveKitConfig missing — returning empty rooms");
    return NextResponse.json({ rooms: [] });
  }
  markAgentPoll();
  const { data } = await supabaseAdmin
    .from("round_two_interviews")
    .select('id, "livekitRoom", "organizationId", "sourceSessionId", "transcriptLanguage"')
    .eq("status", "live")
    .limit(50);
  const sttByOrg = new Map<string, ReturnType<typeof resolveRoundTwoStt>>();
  const sttFor = (orgId: string) => {
    if (!sttByOrg.has(orgId)) sttByOrg.set(orgId, resolveRoundTwoStt(orgId).catch(() => []));
    return sttByOrg.get(orgId)!;
  };
  // Gemini takes language hints (Hindi / Indian English) from the round 1 interview.
  const withLanguages = async (list: Awaited<ReturnType<typeof resolveRoundTwoStt>>, sourceSessionId: string | null, transcriptLanguage: string | null) => {
    if (!list.some((t) => t.provider === "gemini")) return list;
    const languages = await roundTwoSttLanguages({ sourceSessionId, transcriptLanguage });
    return list.map((t) => (t.provider === "gemini" ? { ...t, languages } : t));
  };
  const rooms = await Promise.all(
    (data ?? []).map(async (r) => ({
      roundTwoId: r.id as string,
      room: r.livekitRoom as string,
      stt: await withLanguages(await sttFor(r.organizationId as string), r.sourceSessionId as string | null, r.transcriptLanguage as string | null),
      token: await mintRoomToken({
        room: r.livekitRoom as string,
        identity: agentIdentity(r.id as string),
        name: "Transcriber",
        kind: "agent",
        ttlSeconds: 60 * 60 * 4,
      }),
    })),
  );
  log.info(
    "agent rooms",
    `count=${rooms.length}`,
    rooms
      .map((r) => `${r.roundTwoId.slice(0, 8)}… stt=${r.stt.map((t) => t.provider).join(",") || "NONE"}`)
      .join(" | ") || "(none live)",
  );
  for (const r of rooms) {
    if (!r.stt.length) {
      log.warn("room has zero STT targets — live transcript will stay empty", r.roundTwoId);
    }
  }
  return NextResponse.json({ rooms });
}
