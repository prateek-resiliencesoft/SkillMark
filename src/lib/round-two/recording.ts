/**
 * Round 2 recording + snapshots (pure helpers, no I/O).
 *
 * The candidate's browser records three audio tracks while the round runs and
 * uploads them in ~10 s parts, like round 1 (see src/lib/mic-track-recorder.ts):
 *   mix   – candidate mic + everyone they hear (playback in the report)
 *   cand  – the candidate's mic only           (transcript, "Candidate" lines)
 *   panel – everything the candidate hears     (transcript, "Interviewer" lines)
 * Part file name: r2{track}-{roundTwoId}-{runId}-{seq}-{elapsedSec}.{ext}
 * runId = that recorder's start time (epoch ms); a rejoin starts a new run.
 *
 * Camera snapshots (one at start, then every minute, like round 1's periodic captures):
 *   r2snap-{roundTwoId}-{epochMs}.jpg
 */
import type { RecordingPart, RecordingPartExt, RecordingRun } from "@/lib/recording-parts";
import { compareUserLines, tokenOverlapRatio } from "@/lib/transcript/dedupe";

export const R2_AUDIO_TRACKS = ["mix", "cand", "panel"] as const;
export type R2AudioTrack = (typeof R2_AUDIO_TRACKS)[number];

/** Same cadence as round 1's periodic camera captures. */
export const R2_SNAPSHOT_INTERVAL_MS = 60_000;
/** First snapshot shortly after the candidate is admitted (camera has started). */
export const R2_FIRST_SNAPSHOT_MS = 5_000;
/** Uploads are still accepted this long after the round ends (last parts in flight). */
export const R2_UPLOAD_GRACE_MS = 10 * 60_000;
/** ~4 h of parts at one per 10 s, per track. */
export const R2_MAX_PARTS_PER_TRACK = 1_500;
export const R2_MAX_SNAPSHOTS = 300;

/** Transcript rows rebuilt from the recording carry these participant ids (live rows use LiveKit identities). */
export const R2_RECORDING_PARTICIPANT = { candidate: "recording:candidate", interviewer: "recording:panel" } as const;
export const isRecordingRow = (participantId: string | null | undefined) => String(participantId ?? "").startsWith("recording:");

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PART_RE = new RegExp(`^r2(mix|cand|panel)-(${UUID})-(\\d{10,16})-(\\d{1,6})-(\\d{1,6})\\.(webm|m4a|mp4|ogg)$`, "i");
const SNAP_RE = new RegExp(`^r2snap-(${UUID})-(\\d{10,16})\\.jpg$`, "i");

/** Uploads are open while the candidate is in the call, and briefly after it ends (last parts in flight). */
export function roundAcceptsMedia(
  round: { status: string; candidateAdmittedAt?: string | null; endedAt?: string | null },
  now = Date.now(),
): boolean {
  if (!round.candidateAdmittedAt) return false;
  if (round.status === "live") return true;
  if (round.status === "ended" && round.endedAt) return now - Date.parse(round.endedAt) <= R2_UPLOAD_GRACE_MS;
  return false;
}

export function isR2AudioTrack(v: unknown): v is R2AudioTrack {
  return typeof v === "string" && (R2_AUDIO_TRACKS as readonly string[]).includes(v);
}

export function r2PartFileName(opts: {
  track: R2AudioTrack;
  roundTwoId: string;
  runId: number;
  seq: number;
  elapsedSec: number;
  ext: RecordingPartExt;
}): string {
  const seq = String(Math.max(0, Math.trunc(opts.seq))).padStart(5, "0");
  const t = String(Math.max(0, Math.round(opts.elapsedSec)));
  return `r2${opts.track}-${opts.roundTwoId.toLowerCase()}-${Math.trunc(opts.runId)}-${seq}-${t}.${opts.ext}`;
}

export type R2Part = RecordingPart & { track: R2AudioTrack };

export function parseR2PartKey(key: string): R2Part | null {
  const base = key.split("/").pop() ?? "";
  const m = PART_RE.exec(base);
  if (!m) return null;
  return {
    key,
    track: m[1].toLowerCase() as R2AudioTrack,
    sessionId: m[2].toLowerCase(),
    runId: Number(m[3]),
    seq: Number(m[4]),
    elapsedSec: Number(m[5]),
    ext: m[6].toLowerCase() as RecordingPartExt,
  };
}

/** One track's parts grouped into runs (oldest first), parts in seq order, duplicates removed. */
export function groupR2Parts(keys: string[], roundTwoId: string, track: R2AudioTrack): RecordingRun[] {
  const id = roundTwoId.toLowerCase();
  const runs = new Map<number, Map<number, RecordingPart>>();
  for (const k of keys) {
    const p = parseR2PartKey(k);
    if (!p || p.sessionId !== id || p.track !== track) continue;
    const run = runs.get(p.runId) ?? new Map<number, RecordingPart>();
    run.set(p.seq, p);
    runs.set(p.runId, run);
  }
  return Array.from(runs.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([runId, bySeq]) => {
      const parts = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
      return { runId, ext: parts[0].ext, parts, durationSec: parts.reduce((mx, p) => Math.max(mx, p.elapsedSec), 0) };
    });
}

export function r2SnapshotFileName(roundTwoId: string, at: number): string {
  return `r2snap-${roundTwoId.toLowerCase()}-${Math.trunc(at)}.jpg`;
}

export function parseR2SnapshotKey(key: string, roundTwoId: string): { key: string; at: number } | null {
  const m = SNAP_RE.exec(key.split("/").pop() ?? "");
  if (!m || m[1].toLowerCase() !== roundTwoId.toLowerCase()) return null;
  return { key, at: Number(m[2]) };
}

/** The final joined recording for playback. */
export function r2RecordingFileName(roundTwoId: string, ext: string): string {
  return `round2-recording-${roundTwoId.toLowerCase()}.${ext}`;
}

/** Folder (inside the candidate's media folder) that holds one round 2's media. */
export function r2MediaFolder(candidatePrefix: string, roundTwoId: string, kind: "recordings" | "images"): string {
  return `${candidatePrefix.replace(/\/+$/, "")}/${kind}/round2-${roundTwoId.toLowerCase()}`;
}

// ── Transcript from the two tracks ───────────────────────────────────────────

export type R2Clip = { startMs: number; endMs: number; text: string };
export type R2TranscriptRow = {
  speakerRole: "candidate" | "interviewer";
  participantId: string;
  speakerName: string;
  text: string;
  startMs: number;
  endMs: number;
};

/**
 * Candidate clips (mic track) and panel clips (what the candidate heard), both in
 * epoch ms, → transcript rows relative to the round start, in time order.
 * Panel speech the candidate's mic also picked up (speakers, no headphones) shows
 * on the candidate track too; a candidate clip that just repeats an overlapping
 * panel clip is dropped.
 */
export function buildR2TranscriptRows(
  candidate: R2Clip[],
  panel: R2Clip[],
  originMs: number,
  panelName = "Interviewer",
): R2TranscriptRow[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const echoes = (c: R2Clip) =>
    panel.some((p) => {
      if (p.endMs < c.startMs - 1500 || p.startMs > c.endMs + 1500) return false;
      const a = norm(c.text);
      const b = norm(p.text);
      if (!a || !b) return false;
      if (b.includes(a)) return true;
      const words = a.split(" ");
      const pw = new Set(b.split(" "));
      return words.length >= 3 && words.filter((w) => pw.has(w)).length / words.length >= 0.8;
    });
  const rel = (ms: number) => Math.max(0, Math.round(ms - originMs));
  const rows: R2TranscriptRow[] = [
    ...candidate
      .filter((c) => c.text.trim() && !echoes(c))
      .map((c) => ({
        speakerRole: "candidate" as const,
        participantId: R2_RECORDING_PARTICIPANT.candidate,
        speakerName: "Candidate",
        text: c.text.trim(),
        startMs: rel(c.startMs),
        endMs: Math.max(rel(c.startMs), rel(c.endMs)),
      })),
    ...panel
      .filter((p) => p.text.trim())
      .map((p) => ({
        speakerRole: "interviewer" as const,
        participantId: R2_RECORDING_PARTICIPANT.interviewer,
        speakerName: panelName,
        text: p.text.trim(),
        startMs: rel(p.startMs),
        endMs: Math.max(rel(p.startMs), rel(p.endMs)),
      })),
  ];
  return rows.sort((a, b) => a.startMs - b.startMs || (a.speakerRole === "interviewer" ? -1 : 1));
}

const words = (texts: string[]) => texts.reduce((n, t) => n + (t.trim() ? t.trim().split(/\s+/).length : 0), 0);

/**
 * Use the recording transcript instead of the live one?
 *  - no live transcript at all → yes whenever the recording has any speech (cand or panel);
 *  - otherwise only when most clips were transcribed and it keeps ≥ 60% of the
 *    live candidate words (same rule as round 1's automatic pass).
 */
export function shouldUseRecordingTranscript(input: {
  liveCandidateTexts: string[];
  recordingCandidateTexts: string[];
  /** Interviewer / panel track words (optional; used when live is empty). */
  recordingPanelTexts?: string[];
  clipsTotal: number;
  clipsMissed: number;
}): { use: boolean; reason: string } {
  const rec = words(input.recordingCandidateTexts);
  const panel = words(input.recordingPanelTexts ?? []);
  const live = words(input.liveCandidateTexts);
  if (rec === 0 && panel === 0) return { use: false, reason: "no speech in the recording" };
  if (live === 0) return { use: true, reason: "no live transcript" };
  // Live already has candidate speech; recording must also have candidate speech to replace it.
  if (rec === 0) return { use: false, reason: "no candidate speech in the recording" };
  if (input.clipsTotal > 0 && input.clipsMissed / input.clipsTotal > 0.3) {
    return { use: false, reason: `${input.clipsMissed} of ${input.clipsTotal} clips could not be transcribed` };
  }
  if (rec < live * 0.6) return { use: false, reason: `recording kept ${rec} of ${live} live words` };
  return { use: true, reason: `recording ${rec} words vs live ${live}` };
}

/**
 * One poll of the post-end upload wait: empty folder is never "stable" (parts may still be in flight).
 * Done after two consecutive polls with the same non-zero part count.
 */
export function finalPartsWaitStep(
  partCount: number,
  last: number,
  stable: number,
): { last: number; stable: number; done: boolean } {
  if (partCount <= 0) return { last: 0, stable: 0, done: false };
  if (partCount === last) {
    const next = stable + 1;
    return { last: partCount, stable: next, done: next >= 2 };
  }
  return { last: partCount, stable: 0, done: false };
}

// ── Live part STT: continuation headers & agent/part overlap dedupe ──────────

export const isPartParticipant = (participantId: string | null | undefined) =>
  String(participantId ?? "").startsWith("part:");

export type TranscriptOverlapCandidate = {
  text: string;
  startMs: number;
  endMs: number;
};

export type ExistingTranscriptSegment = TranscriptOverlapCandidate & {
  id: string;
  participantId: string | null | undefined;
};

const segmentWords = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/**
 * Finds an already-saved row of the same speakerRole whose time window and words
 * match an incoming live utterance, so `live-part-stt` and the LiveKit agent
 * never stack duplicate transcript lines.
 */
export function findOverlappingTranscriptSegment<T extends ExistingTranscriptSegment>(
  incoming: TranscriptOverlapCandidate,
  existing: readonly T[],
  toleranceMs = 6_000,
): T | null {
  if (!incoming.text.trim()) return null;
  const inWords = segmentWords(incoming.text);
  for (const row of existing) {
    if (!row.text.trim()) continue;
    // Keep separate 1-2 word confirmations ("Yes", "Okay") unless tightly coincident.
    const maxGap = Math.min(inWords, segmentWords(row.text)) <= 2 ? Math.min(toleranceMs, 2_500) : toleranceMs;
    if (row.endMs < incoming.startMs - maxGap || row.startMs > incoming.endMs + maxGap) continue;
    const cmp = compareUserLines(row.text, incoming.text);
    if (cmp === "same" || cmp === "contained" || cmp === "extends" || cmp === "similar" || tokenOverlapRatio(row.text, incoming.text) >= 0.6) {
      return row;
    }
  }
  return null;
}

const WEBM_EBML = [0x1a, 0x45, 0xdf, 0xa3];
const WEBM_CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
const WEBM_SYNTH_CLUSTER = new Uint8Array([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00]);
const MP4_FTYP = [0x66, 0x74, 0x79, 0x70];
const MP4_MOOF = [0x6d, 0x6f, 0x6f, 0x66];

function findBytes(haystack: Uint8Array, needle: readonly number[], from = 0): number {
  const limit = haystack.length - needle.length;
  outer: for (let i = Math.max(0, from); i <= limit; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function startsWithBytes(haystack: Uint8Array, prefix: readonly number[]): boolean {
  if (haystack.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (haystack[i] !== prefix[i]) return false;
  }
  return true;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Extracts the container init segment from part seq=0 (EBML + Tracks before the first
 * WebM Cluster, or ftyp + moov before the first fMP4 moof box) so seq>=1 MediaRecorder
 * continuation slices can be decoded standalone by ffmpeg.
 */
export function extractMediaInitHeader(data: Uint8Array, ext: string): Uint8Array | null {
  const e = ext.toLowerCase();
  if (e === "webm" || e === "mkv") {
    const ebml = findBytes(data.subarray(0, Math.min(data.length, 16)), WEBM_EBML);
    if (ebml < 0) return null;
    const clusterIdx = findBytes(data, WEBM_CLUSTER, ebml + 32);
    return clusterIdx > 32 ? data.subarray(0, clusterIdx) : null;
  }
  if (e === "mp4" || e === "m4a") {
    if (data.length < 16 || findBytes(data.subarray(4, 8), MP4_FTYP) !== 0) return null;
    const moofIdx = findBytes(data, MP4_MOOF, 12);
    return moofIdx >= 12 ? data.subarray(0, moofIdx - 4) : null;
  }
  return null;
}

/**
 * Ensures a MediaRecorder audio part starts with a valid container header before
 * ffmpeg decodes it. Handles cluster-aligned and mid-cluster block-aligned slices.
 */
export function ensureDecodablePartBuffer(
  data: Uint8Array,
  ext: string,
  initHeader: Uint8Array | null,
): Uint8Array {
  const e = ext.toLowerCase();
  if (e === "webm" || e === "mkv") {
    if (findBytes(data.subarray(0, Math.min(data.length, 16)), WEBM_EBML) >= 0) return data;
    if (!initHeader?.length || !data.length) return data;
    if (startsWithBytes(data, WEBM_CLUSTER)) return concatBytes([initHeader, data]);
    // Mid-cluster slice cut on a Matroska SimpleBlock (0xa3) or BlockGroup (0xa0).
    if (data[0] === 0xa3 || data[0] === 0xa0) return concatBytes([initHeader, WEBM_SYNTH_CLUSTER, data]);
    const nextCluster = findBytes(data, WEBM_CLUSTER, 0);
    return nextCluster >= 0
      ? concatBytes([initHeader, data.subarray(nextCluster)])
      : concatBytes([initHeader, WEBM_SYNTH_CLUSTER, data]);
  }
  if (e === "mp4" || e === "m4a") {
    if (data.length >= 8 && findBytes(data.subarray(4, 8), MP4_FTYP) === 0) return data;
    if (!initHeader?.length || !data.length) return data;
    if (data.length >= 8 && findBytes(data.subarray(4, 8), MP4_MOOF) === 0) return concatBytes([initHeader, data]);
    const moofIdx = findBytes(data, MP4_MOOF, 4);
    return moofIdx >= 4 ? concatBytes([initHeader, data.subarray(moofIdx - 4)]) : concatBytes([initHeader, data]);
  }
  return initHeader?.length ? concatBytes([initHeader, data]) : data;
}
