import "server-only";
import path from "node:path";
import { loadCredsPair } from "@/lib/ai/registry";
import { buildUsageStep, recordAiRun } from "@/lib/ai/usage-recorder";
import { listRoomIdentities, sendToIdentities } from "@/lib/livekit";
import { createLogger } from "@/lib/logger";
import {
  ensureDecodablePartBuffer,
  extractMediaInitHeader,
  findOverlappingTranscriptSegment,
  parseR2PartKey,
  type ExistingTranscriptSegment,
  type R2AudioTrack,
} from "@/lib/round-two/recording";
import { DATA_TOPICS, USER_IDENTITY_PREFIX } from "@/lib/round-two/types";
import { listObjectKeys, readFile } from "@/lib/storage";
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
const MAX_CACHED_HEADERS = 200;

type LivePartSttState = {
  inflight: number;
  queue: Array<() => void>;
  doneParts: Set<string>;
  initHeaders: Map<string, Uint8Array>;
  initLookups: Map<string, Promise<Uint8Array | null>>;
};

const g = globalThis as typeof globalThis & { __resiliencesoftInterviewAiR2LivePartStt?: LivePartSttState };
const state: LivePartSttState = (g.__resiliencesoftInterviewAiR2LivePartStt ??= {
  inflight: 0,
  queue: [],
  doneParts: new Set<string>(),
  initHeaders: new Map<string, Uint8Array>(),
  initLookups: new Map<string, Promise<Uint8Array | null>>(),
});

function cacheInitHeader(runKey: string, header: Uint8Array): void {
  if (state.initHeaders.size >= MAX_CACHED_HEADERS && !state.initHeaders.has(runKey)) {
    const oldest = state.initHeaders.keys().next().value;
    if (oldest) state.initHeaders.delete(oldest);
  }
  state.initHeaders.set(runKey, header);
}

async function loadInitHeader(
  runKey: string,
  storageKey: string,
  track: R2AudioTrack,
  roundId: string,
  runId: number,
  ext: string,
): Promise<Uint8Array | null> {
  const cached = state.initHeaders.get(runKey);
  if (cached) return cached;
  const inflightLookup = state.initLookups.get(runKey);
  if (inflightLookup) return inflightLookup;

  const lookup = (async (): Promise<Uint8Array | null> => {
    const folder = path.posix.dirname(storageKey);
    const idLower = roundId.toLowerCase();
    const findPart0 = async () => {
      const keys = await listObjectKeys(`${folder}/`).catch(() => [] as string[]);
      return keys.find((k) => {
        const p = parseR2PartKey(k);
        return p && p.track === track && p.sessionId === idLower && p.runId === runId && p.seq === 0;
      });
    };
    let part0Key = await findPart0();
    if (!part0Key) {
      // Allow brief out-of-order upload arrival if seq=1 hit storage slightly before seq=0 finished.
      await new Promise((res) => setTimeout(res, 1500));
      part0Key = await findPart0();
    }
    if (!part0Key) return null;
    const { data } = await readFile("recordings", part0Key);
    const header = extractMediaInitHeader(data, ext);
    if (header) cacheInitHeader(runKey, header);
    return header;
  })().finally(() => {
    state.initLookups.delete(runKey);
  });

  state.initLookups.set(runKey, lookup);
  return lookup;
}

function enqueue(job: () => Promise<void>): void {
  const run = async () => {
    state.inflight++;
    try {
      await job();
    } finally {
      state.inflight--;
      const next = state.queue.shift();
      if (next) next();
    }
  };
  if (state.inflight < MAX_INFLIGHT) void run();
  else state.queue.push(() => void run());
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
  if (state.doneParts.has(input.storageKey)) return;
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
  if (state.doneParts.has(storageKey)) return;
  if (!ffmpegAvailable()) {
    log.warn("ffmpeg missing — cannot STT live audio parts", round.id);
    return;
  }

  const { merged, routing, orgPlain } = await loadCredsPair(round.organizationId);
  const candidates = selectSttCandidates({ merged, routing, orgPlain });
  if (!candidates.length) {
    log.warn("no STT keys for live part", round.id, describeNoSttReason(merged));
    return;
  }

  const runKey = `${round.id}:${track}:${runId}`;
  let decodeBuf = buf;
  if (seq === 0) {
    const header = extractMediaInitHeader(buf, ext);
    if (header) cacheInitHeader(runKey, header);
  } else {
    const header = await loadInitHeader(runKey, storageKey, track, round.id, runId, ext);
    const repaired = ensureDecodablePartBuffer(buf, ext, header);
    decodeBuf = Buffer.isBuffer(repaired)
      ? repaired
      : Buffer.from(repaired.buffer, repaired.byteOffset, repaired.byteLength);
  }

  const wav = await decodeToWav(decodeBuf, ext);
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
  if (res.usageTokens?.length && round.organizationId) {
    const steps = res.usageTokens.map((u, idx) =>
      buildUsageStep({
        id: idx === 0 ? "r2_stt" : `r2_stt#${idx + 1}`,
        node: "r2_stt",
        label: `Round 2 live STT (${u.provider})`,
        provider: u.provider,
        model: u.model,
        keyTier: u.keyTier,
        promptTokens: u.promptTokens,
        completionTokens: u.completionTokens,
        totalTokens: u.promptTokens + u.completionTokens,
      }),
    );
    void recordAiRun({
      organizationId: round.organizationId,
      flow: "round2-stt",
      subject: { type: "round_two", id: round.id },
      steps,
    });
  }
  if (!res.clips.length) {
    log.info("live part silent/empty", round.id, track, `seq=${seq}`, `durMs=${durationMs}`);
    state.doneParts.add(storageKey);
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
    state.doneParts.add(storageKey);
    return;
  }

  // Idempotent and cross-deduped against LiveKit agent / adjacent part rows.
  const minStart = Math.max(0, Math.min(...rows.map((r) => r.startMs)) - 6_500);
  const maxEnd = Math.max(...rows.map((r) => r.endMs)) + 6_500;
  const { data: nearby } = await supabaseAdmin
    .from("round_two_transcript")
    .select('id, "participantId", text, "startMs", "endMs"')
    .eq("roundTwoId", round.id)
    .eq("speakerRole", speakerRole)
    .gte("endMs", minStart)
    .lte("startMs", maxEnd)
    .limit(50);

  const nearbyRows = ((nearby ?? []) as ExistingTranscriptSegment[]).slice();
  if (nearbyRows.some((e) => e.participantId === participantId)) {
    state.doneParts.add(storageKey);
    return;
  }

  const rowsToInsert = [];
  for (const r of rows) {
    if (findOverlappingTranscriptSegment(r, nearbyRows)) continue;
    rowsToInsert.push(r);
    nearbyRows.push({ id: `${participantId}:${rowsToInsert.length}`, ...r });
  }
  if (!rowsToInsert.length) {
    log.info("live part skipped (covered by existing transcript)", round.id, track, `seq=${seq}`);
    state.doneParts.add(storageKey);
    return;
  }

  const { error } = await supabaseAdmin.from("round_two_transcript").insert(rowsToInsert);
  if (error) throw new Error(error.message);
  state.doneParts.add(storageKey);
  log.info(
    "live part saved",
    round.id,
    track,
    `seq=${seq}`,
    `${rowsToInsert.length} line(s)`,
    rowsToInsert.map((r) => r.text.slice(0, 60)).join(" | "),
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
