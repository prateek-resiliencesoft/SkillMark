import "server-only";
import path from "node:path";
import { loadCredsPair } from "@/lib/ai/registry";
import { buildUsageStep, recordAiRun } from "@/lib/ai/usage-recorder";
import { listRoomIdentities, sendToIdentities } from "@/lib/livekit";
import { createLogger } from "@/lib/logger";
import {
  ensureDecodablePartBuffer,
  extractMediaInitHeader,
  parseR2PartKey,
  type R2AudioTrack,
} from "@/lib/round-two/recording";
import {
  LIVE_PART_QUOTA_COOLDOWN_MS,
  LIVE_PART_STT_BUDGET_MS,
  decideLivePartOutcome,
  liveSttConcurrency,
} from "@/lib/round-two/live-part-retry";
import {
  AGENT_ACTIVE_WINDOW_MS,
  isAgentParticipant,
  planPartRowInsert,
  type RoledSegment,
} from "@/lib/round-two/transcript-sources";
import { DATA_TOPICS, USER_IDENTITY_PREFIX } from "@/lib/round-two/types";
import { panelSpeakerLabel } from "@/lib/round-two/speaker-names";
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

/**
 * Concurrent live-part STT jobs. Was 2, and a per-minute 429 sleep held a slot,
 * so parts queued behind each other and the live transcript fell minutes behind.
 * Rate-limited parts are now re-queued with backoff instead of sleeping in a slot.
 */
const MAX_INFLIGHT = liveSttConcurrency(process.env.ROUND2_LIVE_STT_CONCURRENCY);
const MAX_CACHED_HEADERS = 200;
/** Parts waiting on a retry timer (each holds its ~40 KB buffer). */
const MAX_PENDING_RETRIES = 120;

type LivePartSttState = {
  inflight: number;
  queue: Array<() => void>;
  doneParts: Set<string>;
  pendingRetries: number;
  /** org id → epoch ms until which new live-part STT calls are skipped (quota exhausted). */
  quotaCooldown: Map<string, number>;
  initHeaders: Map<string, Uint8Array>;
  initLookups: Map<string, Promise<Uint8Array | null>>;
};

const g = globalThis as typeof globalThis & { __resiliencesoftInterviewAiR2LivePartStt?: LivePartSttState };
const state: LivePartSttState = (g.__resiliencesoftInterviewAiR2LivePartStt ??= {
  inflight: 0,
  queue: [],
  doneParts: new Set<string>(),
  pendingRetries: 0,
  quotaCooldown: new Map<string, number>(),
  initHeaders: new Map<string, Uint8Array>(),
  initLookups: new Map<string, Promise<Uint8Array | null>>(),
});

state.pendingRetries ??= 0;
state.quotaCooldown ??= new Map<string, number>();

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
  /** 1 for the first try; re-queued parts count up to LIVE_PART_MAX_ATTEMPTS. */
  attempt?: number;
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
      log.warn("live part STT failed", input.round.id, input.track, `seq=${input.seq}`, err instanceof Error ? err.message : err);
    }
  });
}

/** Re-try a part later without holding a queue slot while waiting. */
function requeueLivePart(input: LivePartSttInput, delayMs: number): boolean {
  if (state.pendingRetries >= MAX_PENDING_RETRIES) return false;
  state.pendingRetries++;
  const t = setTimeout(() => {
    state.pendingRetries--;
    scheduleLivePartStt({ ...input, attempt: (input.attempt ?? 1) + 1 });
  }, delayMs);
  (t as { unref?: () => void }).unref?.();
  return true;
}

/**
 * True when the LiveKit agent wrote a line for this speaker role recently
 * (identity-based lines are the source of truth). Per role, so a track the agent
 * isn't hearing still falls back to part STT.
 */
async function agentIsLive(roundId: string, speakerRole: "candidate" | "interviewer"): Promise<boolean> {
  const since = new Date(Date.now() - AGENT_ACTIVE_WINDOW_MS).toISOString();
  const { data } = await supabaseAdmin
    .from("round_two_transcript")
    .select('"participantId"')
    .eq("roundTwoId", roundId)
    .eq("speakerRole", speakerRole)
    .gte("createdAt", since)
    .not("participantId", "like", "part:%")
    .not("participantId", "like", "recording:%")
    .limit(1);
  return ((data ?? []) as { participantId?: string | null }[]).some((r) => isAgentParticipant(r.participantId));
}

async function transcribeLivePart(input: LivePartSttInput): Promise<void> {
  const { round, track, storageKey, buf, ext, runId, seq, elapsedSec } = input;
  if (state.doneParts.has(storageKey)) return;
  if (!ffmpegAvailable()) {
    log.warn("ffmpeg missing — cannot STT live audio parts", round.id);
    return;
  }
  const attempt = input.attempt ?? 1;
  const orgKey = round.organizationId ?? "_";
  const cooldownUntil = state.quotaCooldown.get(orgKey) ?? 0;
  if (cooldownUntil > Date.now()) {
    log.warn(
      "live part skipped: STT quota cooldown",
      round.id,
      track,
      `seq=${seq}`,
      `for ${Math.ceil((cooldownUntil - Date.now()) / 1000)}s — add a Groq/OpenAI key or a paid Gemini key (Settings → AI → Round 2 transcript)`,
    );
    state.doneParts.add(storageKey);
    return;
  }
  // The hidden LiveKit agent (per-participant, identity-based) is writing lines: don't spend quota twice.
  if (await agentIsLive(round.id, track === "cand" ? "candidate" : "interviewer").catch(() => false)) {
    log.info("live part skipped: LiveKit agent is transcribing this round", round.id, track, `seq=${seq}`);
    state.doneParts.add(storageKey);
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
  const t0 = Date.now();
  // Short budget: a per-minute 429 that asks for a longer wait fails fast and the part is re-queued below.
  const res = await transcribeAudioClips(wav, ctx, { deadlineAt: t0 + LIVE_PART_STT_BUDGET_MS });
  const sttMs = Date.now() - t0;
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
  const outcome = decideLivePartOutcome(
    { clips: res.clips.length, segments: res.segments, unTranscribed: res.unTranscribed, failures: res.failures },
    attempt,
  );
  if (outcome.action === "silent" || outcome.action === "empty") {
    log.info(`live part ${outcome.action}`, round.id, track, `seq=${seq}`, `durMs=${durationMs}`, `sttMs=${sttMs}`);
    state.doneParts.add(storageKey);
    return;
  }
  if (outcome.action === "retry") {
    const queued = requeueLivePart(input, outcome.delayMs);
    log.warn(
      queued ? "live part STT failed — re-queued" : "live part STT failed — retry queue full, dropped",
      round.id,
      track,
      `seq=${seq}`,
      `attempt=${attempt}`,
      queued ? `retryInMs=${outcome.delayMs}` : "",
      outcome.reason,
    );
    if (!queued) state.doneParts.add(storageKey);
    return;
  }
  if (outcome.action === "give_up") {
    if (outcome.quota) state.quotaCooldown.set(orgKey, Date.now() + LIVE_PART_QUOTA_COOLDOWN_MS);
    log.warn("live part STT gave up — words in this part are missing from the live transcript", round.id, track, `seq=${seq}`, outcome.reason);
    state.doneParts.add(storageKey);
    return;
  }
  if (outcome.partial) {
    log.warn("live part partly transcribed", round.id, track, `seq=${seq}`, `${res.unTranscribed}/${res.segments} segments failed`, res.failures.slice(0, 2).join("; "));
  }

  const origin = round.startedAt ? Date.parse(round.startedAt) : runId;
  const partEndEpoch = runId + Math.max(0, elapsedSec) * 1000;
  const partStartEpoch = partEndEpoch - durationMs;
  const speakerRole = track === "cand" ? ("candidate" as const) : ("interviewer" as const);
  const participantId = `part:${track}:${runId}:${seq}`;
  let speakerName = "Candidate";
  if (track !== "cand") {
    const { data: parts } = await supabaseAdmin
      .from("round_two_participants")
      .select('"userId", name, email, role, status')
      .eq("roundTwoId", round.id);
    speakerName = panelSpeakerLabel(parts ?? [], participantId, null);
  }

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

  // Idempotent and cross-deduped (both roles) against LiveKit agent lines and adjacent part rows.
  const minStart = Math.max(0, Math.min(...rows.map((r) => r.startMs)) - 6_500);
  const maxEnd = Math.max(...rows.map((r) => r.endMs)) + 6_500;
  const { data: nearby } = await supabaseAdmin
    .from("round_two_transcript")
    .select('id, "participantId", "speakerRole", text, "startMs", "endMs"')
    .eq("roundTwoId", round.id)
    .gte("endMs", minStart)
    .lte("startMs", maxEnd)
    .limit(100);

  const nearbyRows = ((nearby ?? []) as RoledSegment[]).slice();
  if (nearbyRows.some((e) => e.participantId === participantId)) {
    state.doneParts.add(storageKey);
    return;
  }

  const rowsToInsert = [];
  const deleteIds = new Set<string>();
  const skipped: string[] = [];
  for (const r of rows) {
    const plan = planPartRowInsert(r, nearbyRows.filter((e) => !deleteIds.has(e.id)));
    if (plan.action === "skip") {
      skipped.push(plan.reason);
      continue;
    }
    plan.deleteIds.forEach((id) => deleteIds.add(id));
    rowsToInsert.push(r);
    nearbyRows.push({ id: `${participantId}:${rowsToInsert.length}`, ...r });
  }
  if (!rowsToInsert.length) {
    log.info("live part skipped (covered by existing transcript)", round.id, track, `seq=${seq}`, skipped.join(","));
    state.doneParts.add(storageKey);
    return;
  }

  const { error } = await supabaseAdmin.from("round_two_transcript").insert(rowsToInsert);
  if (error) throw new Error(error.message);
  state.doneParts.add(storageKey);
  const bleedIds = [...deleteIds].filter((id) => !id.startsWith(participantId));
  if (bleedIds.length) {
    // Candidate words that the panel mic also caught were saved as "Interviewer": drop that copy.
    const { error: delErr } = await supabaseAdmin
      .from("round_two_transcript")
      .delete()
      .eq("roundTwoId", round.id)
      .like("participantId", "part:%")
      .in("id", bleedIds);
    if (delErr) log.warn("cross-role duplicate cleanup failed", round.id, delErr.message);
  }
  const lagMs = Date.now() - partEndEpoch;
  log.info(
    "live part saved",
    round.id,
    track,
    `seq=${seq}`,
    `attempt=${attempt}`,
    `sttMs=${sttMs}`,
    `lagMs=${lagMs}`,
    `${rowsToInsert.length} line(s)`,
    bleedIds.length ? `replaced ${bleedIds.length} cross-role copy` : "",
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
