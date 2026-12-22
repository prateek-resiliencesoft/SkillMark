import { NextResponse } from "next/server";
import { z } from "zod";
import { buildUsageStep, recordAiRun } from "@/lib/ai/usage-recorder";
import { listRoomIdentities, sendToIdentities } from "@/lib/livekit";
import { createLogger } from "@/lib/logger";
import {
  findOverlappingTranscriptSegment,
  isPartParticipant,
  type ExistingTranscriptSegment,
} from "@/lib/round-two/recording";
import { crossRolePartCopies, type RoledSegment } from "@/lib/round-two/transcript-sources";
import { DATA_TOPICS, USER_IDENTITY_PREFIX, speakerRoleForIdentity } from "@/lib/round-two/types";
import { panelSpeakerLabel } from "@/lib/round-two/speaker-names";
import { compareUserLines } from "@/lib/transcript/dedupe";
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
  sttUsage: z
    .object({
      provider: z.string().min(1).max(40),
      model: z.string().min(1).max(160),
      keyTier: z.enum(["free", "paid"]).optional(),
      promptTokens: z.number().int().min(0),
      completionTokens: z.number().int().min(0),
      totalTokens: z.number().int().min(0),
    })
    .optional(),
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
    .select('id, "organizationId", status, "startedAt", "livekitRoom"')
    .eq("id", s.roundTwoId)
    .maybeSingle();
  if (!round || round.status !== "live") {
    log.warn("rejected: round not live", s.roundTwoId, round?.status ?? "missing");
    return NextResponse.json({ error: "Round not live" }, { status: 409 });
  }
  const organizationId = (round as { organizationId?: string | null }).organizationId ?? null;
  if (organizationId && s.sttUsage && s.sttUsage.totalTokens > 0) {
    const startedIso = new Date(s.startedAt).toISOString();
    const endedIso = new Date(s.endedAt).toISOString();
    void recordAiRun({
      organizationId,
      flow: "round2-stt",
      subject: { type: "round_two", id: s.roundTwoId },
      steps: [
        buildUsageStep({
          node: "round2-stt",
          label: `Live speech-to-text (${s.sttUsage.provider})`,
          provider: s.sttUsage.provider,
          model: s.sttUsage.model,
          keyTier: s.sttUsage.keyTier ?? "paid",
          promptTokens: s.sttUsage.promptTokens,
          completionTokens: s.sttUsage.completionTokens,
          totalTokens: s.sttUsage.totalTokens,
          detail: `${speakerRole} · ${s.text.length} chars`,
          startedAt: s.startedAt,
        }),
      ],
      tokens: s.sttUsage.totalTokens,
      startedAt: startedIso,
      endedAt: endedIso,
    });
  }

  const origin = round.startedAt ? new Date(round.startedAt as string).getTime() : s.startedAt;
  const startMs = Math.max(0, s.startedAt - origin);
  const endMs = Math.max(startMs, s.endedAt - origin);
  let speakerName = speakerRole === "candidate" ? "Candidate" : s.name ?? null;
  if (speakerRole !== "candidate" && (!speakerName || speakerName.trim().toLowerCase() === "interviewer")) {
    const { data: parts } = await supabaseAdmin
      .from("round_two_participants")
      .select('"userId", name, email, role, status')
      .eq("roundTwoId", s.roundTwoId);
    speakerName = panelSpeakerLabel(parts ?? [], s.identity, speakerName);
  }

  const { data: nearby } = await supabaseAdmin
    .from("round_two_transcript")
    .select('id, "participantId", "speakerRole", text, "startMs", "endMs"')
    .eq("roundTwoId", s.roundTwoId)
    .gte("endMs", Math.max(0, startMs - 6_500))
    .lte("startMs", endMs + 6_500)
    .limit(100);

  const nearbyAll = (nearby ?? []) as RoledSegment[];
  const overlap = findOverlappingTranscriptSegment(
    { text: s.text, startMs, endMs },
    nearbyAll.filter((r) => r.speakerRole === speakerRole) as ExistingTranscriptSegment[],
  );
  // Speaker comes from the LiveKit identity: the same words saved from the other
  // browser track (panel mic caught the candidate, or vice versa) are mic bleed.
  const bleedIds = crossRolePartCopies({ text: s.text, startMs, endMs, speakerRole }, nearbyAll);
  if (bleedIds.length) {
    const { error: delErr } = await supabaseAdmin
      .from("round_two_transcript")
      .delete()
      .eq("roundTwoId", s.roundTwoId)
      .like("participantId", "part:%")
      .in("id", bleedIds);
    if (delErr) log.warn("cross-role part cleanup failed", s.roundTwoId, delErr.message);
    else log.info("removed cross-role part copies", s.roundTwoId, speakerRole, `n=${bleedIds.length}`);
  }

  if (overlap) {
    const canUpgradePartRow =
      isPartParticipant(overlap.participantId) &&
      compareUserLines(overlap.text, s.text) !== "contained" &&
      s.text.length >= overlap.text.length;
    if (!canUpgradePartRow) {
      return NextResponse.json({ ok: true, deduped: true });
    }
    const { error: upErr } = await supabaseAdmin
      .from("round_two_transcript")
      .update({
        participantId: s.identity,
        speakerName,
        text: s.text,
        startMs: Math.min(overlap.startMs, startMs),
        endMs: Math.max(overlap.endMs, endMs),
      })
      .eq("id", overlap.id);
    if (upErr) {
      log.error("upgrade overlapping part row failed", s.roundTwoId, s.identity, upErr.message);
      return NextResponse.json({ error: upErr.message }, { status: 500 });
    }
  } else {
    const { error } = await supabaseAdmin.from("round_two_transcript").insert({
      roundTwoId: s.roundTwoId,
      speakerRole,
      participantId: s.identity,
      speakerName,
      text: s.text,
      startMs,
      endMs,
    });
    if (error) {
      log.error("insert failed", s.roundTwoId, s.identity, error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  log.info(
    "segment saved",
    s.roundTwoId,
    speakerRole,
    s.identity,
    `${s.text.length} chars`,
    `t=${startMs}-${endMs}ms`,
    overlap ? "(upgraded live part)" : "",
    s.text.slice(0, 80).replace(/\s+/g, " "),
  );

  const panel = (await listRoomIdentities(round.livekitRoom as string)).filter((i) => i.startsWith(USER_IDENTITY_PREFIX));
  log.info("fanout transcript bump", s.roundTwoId, `panelRecipients=${panel.length}`, panel.join(",") || "(none)");
  await sendToIdentities(round.livekitRoom as string, panel, DATA_TOPICS.transcript, { roundTwoId: s.roundTwoId });
  // Agent stores interviewer + candidate lines; analysis runs after the candidate answers so Q↔A is complete.
  if (speakerRole === "candidate") scheduleTurnCopilot(s.roundTwoId);
  return NextResponse.json({ ok: true });
}
