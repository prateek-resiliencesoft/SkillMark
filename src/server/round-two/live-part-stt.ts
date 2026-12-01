import "server-only";
import { loadCredsPair } from "@/lib/ai/registry";
import { listRoomIdentities, sendToIdentities } from "@/lib/livekit";
import { createLogger } from "@/lib/logger";
import type { R2AudioTrack } from "@/lib/round-two/recording";
import { DATA_TOPICS, USER_IDENTITY_PREFIX } from "@/lib/round-two/types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { decodeToWav, ffmpegAvailable } from "@/lib/transcript/mic-runs-server";
import { describeNoSttReason, selectSttCandidates } from "@/lib/transcript/stt-engines";
import { transcribeAudioClips } from "@/lib/transcript/stt-pipeline";
import { buildPromptHint, buildVocabulary } from "@/lib/transcript/stt-vocab";
import { repairRomanHinglish } from "@/lib/transcript/transliterate";
import { scheduleTurnCopilot } from "@/server/round-two/copilot";
import { roundTwoSttLanguages, type RoundMediaRow } from "@/server/round-two/media";

const log = createLogger("round-two/live-part-stt");

/** Cap concurrent live-part STT jobs (Gemini free tier is tiny). */
const MAX_INFLIGHT = 2;
let inflight = 0;
const queue: Array<() => void> = [];
const doneParts = new Set<string>();

function enqueue(job: () => Promise<void>): void {
  const run = async () => {
    inflight++;
    try {
      await job();
    } finally {
      inflight--;
      const next = queue.shift();
      if (next) next();
    }
  };
  if (inflight < MAX_INFLIGHT) void run();
  else queue.push(() => void run());
}

export type LivePartSttInput = {
  round: RoundMediaRow;
  track: R2AudioTrack;
  storageKey: string;
  buf: Buffer;
  /** Filename extension without dot (webm / m4a / …). */
  ext: string;
  runId: number;
  seq: number;
  elapsedSec: number;
};

/**
 * Round-1-style STT: each ~10s cand/panel upload becomes live transcript lines
 * (does not wait for the hidden LiveKit agent). Fire-and-forget after upload.
 *
 * participantId uses `part:` (not `recording:`) so post-call refine can still
 * rebuild from the full joined tracks.
 */
export function scheduleLivePartStt(input: LivePartSttInput): void {
  if (input.track !== "cand" && input.track !== "panel") return;
  if (doneParts.has(input.storageKey)) return;
  enqueue(async () => {
    try {
      await transcribeLivePart(input);
    } catch (err) {
      log.warn("live part STT failed", input.round.id, input.track, input.seq, err instanceof Error ? err.message : err);
    }
  });
}

async function transcribeLivePart(input: LivePartSttInput): Promise<void> {
  const { round, track, storageKey, buf, ext, runId, seq, elapsedSec } = input;
  if (doneParts.has(storageKey)) return;
  if (!ffmpegAvailable()) {
    log.warn("ffmpeg missing — cannot STT live audio parts", round.id);
    return;
  }

  const { merged, routing } = await loadCredsPair(round.organizationId);
  const candidates = selectSttCandidates({ merged, routing });
  if (!candidates.length) {
    log.warn("no STT keys for live part", round.id, describeNoSttReason(merged));
    return;
  }

  const wav = await decodeToWav(buf, ext);
  const durationMs = Math.max(500, Math.round((wav.pcm.length / wav.sampleRate) * 1000));
  const languages = await roundTwoSttLanguages(round);
  const vocabulary = buildVocabulary({
    interviewTitle: round.title,
    terms: [],
    texts: [],
  });
  const ctx = {
    candidates,
    languages,
    vocabulary,
    promptHint: buildPromptHint(vocabulary, { hindi: languages.hindi }),
  };
  const res = await transcribeAudioClips(wav, ctx, { deadlineAt: Date.now() + 45_000 });
  if (!res.clips.length) {
    log.info("live part silent/empty", round.id, track, `seq=${seq}`, `durMs=${durationMs}`);
    doneParts.add(storageKey);
    return;
  }

  const origin = round.startedAt ? Date.parse(round.startedAt) : runId;
  const partEndEpoch = runId + Math.max(0, elapsedSec) * 1000;
  const partStartEpoch = partEndEpoch - durationMs;
  const speakerRole = track === "cand" ? ("candidate" as const) : ("interviewer" as const);
  const participantId = `part:${track}:${runId}:${seq}`;
  const speakerName = track === "cand" ? "Candidate" : "Interviewer";

  const rows = res.clips
    .map((c) => {
      const text = repairRomanHinglish(c.text, { vocabulary }).trim();
      if (!text) return null;
      const absStart = partStartEpoch + c.startSec * 1000;
      const absEnd = partStartEpoch + c.endSec * 1000;
      const startMs = Math.max(0, Math.round(absStart - origin));
      const endMs = Math.max(startMs, Math.round(absEnd - origin));
      return {
        roundTwoId: round.id,
        speakerRole,
        participantId,
        speakerName,
        text,
        startMs,
        endMs,
      };
    })
    .filter((r): r is NonNullable<typeof r> => !!r);

  if (!rows.length) {
    doneParts.add(storageKey);
    return;
  }

  // Idempotent: same part re-upload shouldn't duplicate.
  const { data: existing } = await supabaseAdmin
    .from("round_two_transcript")
    .select("id")
    .eq("roundTwoId", round.id)
    .eq("participantId", participantId)
    .limit(1);
  if (existing?.length) {
    doneParts.add(storageKey);
    return;
  }

  const { error } = await supabaseAdmin.from("round_two_transcript").insert(rows);
  if (error) throw new Error(error.message);
  doneParts.add(storageKey);
  log.info(
    "live part saved",
    round.id,
    track,
    `seq=${seq}`,
    `${rows.length} line(s)`,
    rows.map((r) => r.text.slice(0, 60)).join(" | "),
  );

  const { data: roomRow } = await supabaseAdmin
    .from("round_two_interviews")
    .select('"livekitRoom"')
    .eq("id", round.id)
    .maybeSingle();
  const room = (roomRow as { livekitRoom?: string | null } | null)?.livekitRoom;
  if (room) {
    const panel = (await listRoomIdentities(room)).filter((i) => i.startsWith(USER_IDENTITY_PREFIX));
    await sendToIdentities(room, panel, DATA_TOPICS.transcript, { roundTwoId: round.id }).catch(() => undefined);
  }
  if (speakerRole === "candidate") scheduleTurnCopilot(round.id);
}
