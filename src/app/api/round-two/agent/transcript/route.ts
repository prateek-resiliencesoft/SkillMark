import { NextResponse } from "next/server";
import { z } from "zod";
import { listRoomIdentities, sendToIdentities } from "@/lib/livekit";
import { createLogger } from "@/lib/logger";
import { DATA_TOPICS, USER_IDENTITY_PREFIX, speakerRoleForIdentity } from "@/lib/round-two/types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isAgentRequest } from "@/server/round-two/agent-auth";
import { scheduleTurnCopilot } from "@/server/round-two/copilot";

export const dynamic = "force-dynamic";

const log = createLogger("api/round-two/agent/transcript");

const Segment = z.object({
  roundTwoId: z.string().uuid(),
  identity: z.string().min(1).max(200),
  name: z.string().max(200).optional(),
  text: z.string().trim().min(1).max(8000),
  /** Epoch ms of utterance start / end (fractional values are rounded). */
  startedAt: z.number().positive().transform(Math.round),
  endedAt: z.number().positive().transform(Math.round),
});

/** Agent posts one final STT utterance; app stores it, fans out to the panel, nudges the copilot. */
export async function POST(req: Request) {
  if (!isAgentRequest(req)) {
    log.warn("rejected: bad or missing ROUND2_AGENT_SECRET bearer");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = Segment.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    log.warn("rejected: invalid segment", parsed.error.flatten());
    return NextResponse.json({ error: "Invalid segment" }, { status: 400 });
  }
  const s = parsed.data;
  const speakerRole = speakerRoleForIdentity(s.identity);
  if (!speakerRole) {
    log.warn("rejected: unknown speaker identity", s.roundTwoId, s.identity);
    return NextResponse.json({ error: "Unknown speaker" }, { status: 400 });
  }

  const { data: round } = await supabaseAdmin
    .from("round_two_interviews")
    .select('id, status, "startedAt", "livekitRoom"')
    .eq("id", s.roundTwoId)
    .maybeSingle();
  if (!round || round.status !== "live") {
    log.warn("rejected: round not live", s.roundTwoId, round?.status ?? "missing");
    return NextResponse.json({ error: "Round not live" }, { status: 409 });
  }

  const origin = round.startedAt ? new Date(round.startedAt as string).getTime() : s.startedAt;
  const startMs = Math.max(0, s.startedAt - origin);
  const endMs = Math.max(startMs, s.endedAt - origin);
  const { error } = await supabaseAdmin.from("round_two_transcript").insert({
    roundTwoId: s.roundTwoId,
    speakerRole,
    participantId: s.identity,
    speakerName: speakerRole === "candidate" ? "Candidate" : s.name ?? null,
    text: s.text,
    startMs,
    endMs,
  });
  if (error) {
    log.error("insert failed", s.roundTwoId, s.identity, error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  log.info(
    "segment saved",
    s.roundTwoId,
    speakerRole,
    s.identity,
    `${s.text.length} chars`,
    `t=${startMs}-${endMs}ms`,
    s.text.slice(0, 80).replace(/\s+/g, " "),
  );

  const panel = (await listRoomIdentities(round.livekitRoom as string)).filter((i) => i.startsWith(USER_IDENTITY_PREFIX));
  log.info("fanout transcript bump", s.roundTwoId, `panelRecipients=${panel.length}`, panel.join(",") || "(none)");
  await sendToIdentities(round.livekitRoom as string, panel, DATA_TOPICS.transcript, { roundTwoId: s.roundTwoId });
  // Agent stores interviewer + candidate lines; analysis runs after the candidate answers so Q↔A is complete.
  if (speakerRole === "candidate") scheduleTurnCopilot(s.roundTwoId);
  return NextResponse.json({ ok: true });
}
