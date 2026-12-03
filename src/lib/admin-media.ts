/**
 * Pure admin media helpers: MIME normalization, recording classification,
 * multi-part stream Range math, session grouping/sorting, redundant-part and
 * orphan detection, and safe download filename generation.
 *
 * Pure TypeScript (no DB or filesystem I/O) so unit tests exercise all logic
 * directly.
 */
import { isActiveContentType } from "@/lib/forms/schema";
import { parseRangeHeader, type ByteRange } from "@/lib/http-range";
import {
  contiguousMicParts,
  groupMicParts,
  groupRecordingParts,
  parseMicPartKey,
  parseRecordingPartKey,
  type RecordingPart,
  type RecordingPartExt,
  type RecordingRun,
} from "@/lib/recording-parts";
import { isSafeObjectPath, normalizeObjectPath } from "@/lib/tenant-storage";

// ── Content-Type mapping & inline safety ────────────────────────────────────

const EXT_TO_MIME: Record<string, string> = {
  webm: "audio/webm",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/mp4",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  json: "application/json",
  txt: "text/plain; charset=utf-8",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const MIME_ALIASES: Record<string, string> = {
  "audio/m4a": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/mp4a-latm": "audio/mp4",
  "audio/aac": "audio/mp4",
  "audio/mp3": "audio/mpeg",
  "audio/x-mpeg": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "image/jpg": "image/jpeg",
};

/** Types safe to render inline in <audio>, <video>, or <img> without XSS risk. */
export const INLINE_MEDIA_MIMES = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "video/webm",
  "video/mp4",
  "video/ogg",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export function extFromKey(key: string): string {
  const base = key.split("/").pop() ?? "";
  const i = base.lastIndexOf(".");
  return i >= 0 ? base.slice(i + 1).toLowerCase() : "";
}

/**
 * Normalize a stored MIME type and fall back to extension when stored type is
 * missing or generic (`application/octet-stream`).
 * Note: `.m4a` and `audio/m4a` normalize to `audio/mp4` so browsers play them
 * even under `X-Content-Type-Options: nosniff`.
 */
export function normalizeMediaMime(
  key: string,
  storedType?: string | null,
): string {
  const raw = (storedType ?? "").trim();
  const base = raw.split(";")[0].trim().toLowerCase();
  const ext = extFromKey(key);

  if (!base || base === "application/octet-stream" || base === "binary/octet-stream") {
    return EXT_TO_MIME[ext] ?? "application/octet-stream";
  }

  if (MIME_ALIASES[base]) {
    return MIME_ALIASES[base];
  }

  // Keep explicit video/webm or video/mp4 when stored that way.
  if (base === "video/webm" || base === "video/mp4" || base === "video/ogg") {
    return base;
  }

  // Never serve active HTML/SVG/XML/JS types inline.
  if (isActiveContentType(base)) {
    return "application/octet-stream";
  }

  return base;
}

export function isInlineMediaMime(mime: string): boolean {
  const base = mime.split(";")[0].trim().toLowerCase();
  return INLINE_MEDIA_MIMES.has(base);
}

export function extForMediaMime(mime: string): string {
  const base = mime.split(";")[0].trim().toLowerCase();
  if (base === "audio/webm" || base === "video/webm") return "webm";
  if (base === "audio/mp4" || base === "video/mp4") return "m4a";
  if (base === "audio/ogg" || base === "video/ogg") return "ogg";
  if (base === "audio/mpeg") return "mp3";
  if (base === "audio/wav" || base === "audio/x-wav") return "wav";
  return "webm";
}

// ── Recording classification & session ID extraction ────────────────────────

const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const TRANSCRIPT_BACKUP_RE = /^(?:round2-)?transcript-backup-.*\.json$/i;
const ASSEMBLED_RECORDING_RE = /^(?:recording|round2)-.*\.(webm|m4a|mp4|ogg|mp3|wav)$/i;
const AUDIO_EXT_RE = /\.(webm|m4a|mp4|ogg|mp3|wav)$/i;

export type RecordingRole =
  | "assembled"
  | "mic_part"
  | "recording_part"
  | "transcript_backup"
  | "other_audio"
  | "other";

export function classifyRecordingFile(key: string): {
  role: RecordingRole;
  part?: RecordingPart;
  sessionId?: string;
} {
  const base = key.split("/").pop() ?? "";

  const mic = parseMicPartKey(key);
  if (mic) return { role: "mic_part", part: mic, sessionId: mic.sessionId };

  const part = parseRecordingPartKey(key);
  if (part) return { role: "recording_part", part, sessionId: part.sessionId };

  if (TRANSCRIPT_BACKUP_RE.test(base)) {
    const m = UUID_RE.exec(base);
    return { role: "transcript_backup", sessionId: m ? m[1].toLowerCase() : undefined };
  }

  if (ASSEMBLED_RECORDING_RE.test(base)) {
    const m = UUID_RE.exec(base);
    return { role: "assembled", sessionId: m ? m[1].toLowerCase() : undefined };
  }

  if (AUDIO_EXT_RE.test(base)) {
    const m = UUID_RE.exec(base);
    return { role: "other_audio", sessionId: m ? m[1].toLowerCase() : undefined };
  }

  const m = UUID_RE.exec(base);
  return { role: "other", sessionId: m ? m[1].toLowerCase() : undefined };
}

/**
 * Extract a session UUID from a storage key (filename or `session-{uuid}` folder).
 */
export function extractSessionIdFromKey(key: string): string | undefined {
  const base = key.split("/").pop() ?? "";
  const fromMic = parseMicPartKey(key);
  if (fromMic) return fromMic.sessionId;
  const fromPart = parseRecordingPartKey(key);
  if (fromPart) return fromPart.sessionId;

  const fromName = UUID_RE.exec(base);
  if (fromName) return fromName[1].toLowerCase();

  const fromFolder = /\/candidates\/session-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i.exec(key);
  if (fromFolder) return fromFolder[1].toLowerCase();

  return undefined;
}

export function isTranscriptBackupFile(key: string): boolean {
  const base = key.split("/").pop() ?? "";
  return TRANSCRIPT_BACKUP_RE.test(base);
}

// ── Multi-part selection & Range slicing math ───────────────────────────────

export type PartWithSize = {
  key: string;
  size: number;
};

export type PartSlice = {
  key: string;
  /** Inclusive byte offset inside this part file. */
  start: number;
  /** Inclusive byte offset inside this part file. */
  end: number;
};

export type MultipartRangePlan =
  | {
      status: 200;
      totalSize: number;
      contentLength: number;
      slices: PartSlice[];
    }
  | {
      status: 206;
      totalSize: number;
      range: ByteRange;
      contentLength: number;
      contentRange: string;
      slices: PartSlice[];
    }
  | {
      status: 416;
      totalSize: number;
      contentRange: string;
    };

/**
 * Compute byte slices across concatenated part files for an HTTP request
 * (full 200 or partial 206 Range, or 416 when unsatisfiable).
 */
export function planMultipartRange(
  parts: readonly PartWithSize[],
  rangeHeader: string | null | undefined,
): MultipartRangePlan {
  const nonEmpty = parts.filter((p) => p.size > 0);
  const totalSize = nonEmpty.reduce((sum, p) => sum + p.size, 0);

  const range = parseRangeHeader(rangeHeader, totalSize);
  if (range === "invalid") {
    return { status: 416, totalSize, contentRange: `bytes */${totalSize}` };
  }

  const reqStart = range ? range.start : 0;
  const reqEnd = range ? range.end : totalSize - 1;
  const slices: PartSlice[] = [];

  if (totalSize > 0 && reqStart <= reqEnd) {
    let cursor = 0;
    for (const part of nonEmpty) {
      const partStart = cursor;
      const partEnd = cursor + part.size - 1;
      cursor += part.size;

      if (partEnd < reqStart) continue;
      if (partStart > reqEnd) break;

      const sliceStart = Math.max(reqStart, partStart) - partStart;
      const sliceEnd = Math.min(reqEnd, partEnd) - partStart;
      slices.push({ key: part.key, start: sliceStart, end: sliceEnd });
    }
  }

  if (range) {
    const contentLength = range.end - range.start + 1;
    return {
      status: 206,
      totalSize,
      range,
      contentLength,
      contentRange: `bytes ${range.start}-${range.end}/${totalSize}`,
      slices,
    };
  }

  return {
    status: 200,
    totalSize,
    contentLength: totalSize,
    slices,
  };
}

export type SelectedPartsRun = {
  kind: "mic_part" | "recording_part";
  runId: number;
  ext: RecordingPartExt;
  parts: RecordingPart[];
  durationSec: number;
  /** True if multiple runs exist (e.g. candidate reloaded or switched mic). */
  multipleRuns: boolean;
  allRuns: RecordingRun[];
};

/**
 * Pick the best playable contiguous part run (starting at seq=0 so the WebM/MP4
 * container header is present). Prefers the longest contiguous run when
 * multiple runs exist.
 */
export function selectBestContiguousRun(
  runs: RecordingRun[],
  kind: "mic_part" | "recording_part",
): SelectedPartsRun | null {
  if (!runs.length) return null;

  const candidates = runs
    .map((run) => ({
      run,
      contiguous: contiguousMicParts(run),
    }))
    .filter((x) => x.contiguous.length > 0);

  if (!candidates.length) return null;

  candidates.sort((a, b) => {
    const durDiff =
      b.contiguous[b.contiguous.length - 1].elapsedSec -
      a.contiguous[a.contiguous.length - 1].elapsedSec;
    if (durDiff !== 0) return durDiff;
    const lenDiff = b.contiguous.length - a.contiguous.length;
    if (lenDiff !== 0) return lenDiff;
    return b.run.runId - a.run.runId;
  });

  const best = candidates[0];
  return {
    kind,
    runId: best.run.runId,
    ext: best.contiguous[0].ext,
    parts: best.contiguous,
    durationSec: best.contiguous.reduce((mx, p) => Math.max(mx, p.elapsedSec), 0),
    multipleRuns: runs.length > 1,
    allRuns: runs,
  };
}

/**
 * Select the ordered contiguous `micpart-*` (or fallback `part-*`) chunks for
 * a given session ID.
 */
export function selectSessionPartsForPlayback(
  keys: string[],
  sessionId: string,
  prefer: "mic" | "recording" = "mic",
): SelectedPartsRun | null {
  const micRuns = groupMicParts(keys, sessionId);
  const recRuns = groupRecordingParts(keys, sessionId);
  if (prefer === "mic") {
    return (
      selectBestContiguousRun(micRuns, "mic_part") ??
      selectBestContiguousRun(recRuns, "recording_part")
    );
  }
  return (
    selectBestContiguousRun(recRuns, "recording_part") ??
    selectBestContiguousRun(micRuns, "mic_part")
  );
}

// ── Safe filenames & path traversal checks ──────────────────────────────────

export function sanitizeDownloadFilename(name: string, fallback = "download"): string {
  const cleaned = name
    .replace(/[\r\n]/g, "")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

export function buildSessionAudioFilename(opts: {
  candidateName?: string | null;
  sessionId: string;
  ext?: string | null;
  suffix?: string;
}): string {
  const cand = (opts.candidateName ?? "candidate")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "candidate";
  const shortSid = opts.sessionId.replace(/[^a-z0-9-]/gi, "").slice(0, 8) || "session";
  const cleanExt = (opts.ext ?? "webm").replace(/[^a-z0-9]/gi, "").toLowerCase() || "webm";
  const tag = opts.suffix ? `-${opts.suffix}` : "";
  return sanitizeDownloadFilename(`${cand}-${shortSid}${tag}-recording.${cleanExt}`, `recording.${cleanExt}`);
}

const RESERVED_KEY_NAME = /(\.meta|\.part-\d+-\d+)$/i;

/**
 * Pure path-traversal guard matching `localPathForKey`: rejects empty keys,
 * dot segments (raw or percent-encoded), backslashes, NUL bytes, and internal
 * sidecar/temp names.
 */
export function isValidAdminStorageKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed || /[\0\\]/.test(trimmed)) return false;
  const clean = normalizeObjectPath(trimmed);
  if (!clean || !isSafeObjectPath(clean)) return false;
  const segments = clean.split("/").filter(Boolean);
  if (!segments.length) return false;
  if (RESERVED_KEY_NAME.test(segments[segments.length - 1])) return false;
  return true;
}

// ── Session grouping, primary audio choice, orphan & redundant detection ────

export type MediaFileRecord = {
  id: string;
  key: string;
  name: string;
  category: "recording" | "screenshot" | "resume" | "raw";
  contentType?: string;
  size: number;
  createdAt?: string;
  signedUrl: string;
  folderPrefix?: string;
  candidateName?: string;
  candidateEmail?: string;
  candidateId?: string;
  sessionId?: string;
  interviewId?: string;
  interviewTitle?: string;
  projectId?: string;
  projectName?: string;
  organizationId?: string;
  organizationName?: string;
  /** True when the session/candidate no longer exists in the DB. */
  orphan?: boolean;
  /** True when this is a part chunk superseded by a complete assembled recording. */
  redundant?: boolean;
  /** Recording role for items in recordings/. */
  recordingRole?: RecordingRole;
  partSeq?: number;
  partRunId?: number;
  partElapsedSec?: number;
};

export type SessionPrimaryAudio = {
  /** URL that streams the single playable audio (assembled or merged chunks). */
  streamUrl: string;
  /** URL that downloads the single playable audio with Content-Disposition. */
  downloadUrl: string;
  downloadFilename: string;
  contentType: string;
  sizeBytes: number;
  source: "assembled" | "merged_mic_parts" | "merged_recording_parts" | "other_audio";
  /** Object key when backed by a single assembled/standalone file. */
  objectKey?: string;
  /** Number of chunks combined when source is merged_*_parts. */
  partCount?: number;
  /** Approximate duration in seconds from part metadata, if known. */
  estimatedDurationSec?: number;
  /** Optional alternate candidate-only mic stream when assembled recording is primary. */
  micFallbackUrl?: string;
  micFallbackDownloadUrl?: string;
  micFallbackFilename?: string;
  micFallbackPartCount?: number;
};

export type SessionMediaGroup = {
  /** Real session UUID when known, else `folder:<prefix>`. */
  groupKey: string;
  sessionId: string | null;
  candidateName: string;
  candidateEmail?: string;
  candidateId?: string;
  interviewId?: string;
  interviewTitle?: string;
  projectId?: string;
  projectName?: string;
  organizationId?: string;
  organizationName?: string;
  folderPrefix?: string;
  /** Newest file timestamp (or session timestamp) for sorting newest first. */
  createdAt?: string;
  /** True when no DB session or candidate record matches this group. */
  orphan: boolean;
  /** Exactly ONE primary playable audio for this session (or null if none). */
  primaryAudio: SessionPrimaryAudio | null;
  /** Individual assembled/standalone audio files (usually 0 or 1). */
  assembledRecordings: MediaFileRecord[];
  /** Individual micpart-* chunks ordered by (runId, seq) — collapsed in UI. */
  micParts: MediaFileRecord[];
  /** Individual part-* chunks ordered by (runId, seq) — collapsed in UI. */
  recordingParts: MediaFileRecord[];
  /** Transcript backup JSON files (NOT audio). */
  transcriptBackups: MediaFileRecord[];
  /** Proctoring screenshots/webcam images. */
  images: MediaFileRecord[];
  /** Candidate CVs / resumes. */
  cv: MediaFileRecord[];
  /** Any other files. */
  raw: MediaFileRecord[];
  /** Keys of parts safe to delete because a complete assembled recording exists. */
  redundantPartKeys: string[];
  redundantPartBytes: number;
  /** All keys belonging to this group's audio (for "Delete session audio"). */
  allAudioKeys: string[];
  /** All keys in this group (for "Delete all session files"). */
  allKeys: string[];
  totalFiles: number;
  totalSizeBytes: number;
};

export function adminFileStreamUrl(key: string, opts?: { download?: boolean; filename?: string }): string {
  const params = new URLSearchParams({ key });
  if (opts?.download) params.set("download", "1");
  if (opts?.filename) params.set("filename", opts.filename);
  return `/api/admin/media/file?${params.toString()}`;
}

export function adminSessionAudioUrl(
  sessionId: string,
  opts?: { source?: "auto" | "assembled" | "mic"; download?: boolean; filename?: string },
): string {
  const params = new URLSearchParams();
  if (opts?.source && opts.source !== "auto") params.set("source", opts.source);
  if (opts?.download) params.set("download", "1");
  if (opts?.filename) params.set("filename", opts.filename);
  const qs = params.toString();
  return `/api/admin/media/session/${encodeURIComponent(sessionId)}/audio${qs ? `?${qs}` : ""}`;
}

export function adminSessionArchiveUrl(sessionId: string): string {
  return `/api/admin/media/session/${encodeURIComponent(sessionId)}/archive`;
}

function comparePartItems(a: MediaFileRecord, b: MediaFileRecord): number {
  const runDiff = (a.partRunId ?? 0) - (b.partRunId ?? 0);
  if (runDiff !== 0) return runDiff;
  const seqDiff = (a.partSeq ?? 0) - (b.partSeq ?? 0);
  if (seqDiff !== 0) return seqDiff;
  return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
}

/**
 * Determine which part files are genuinely redundant (a complete, non-empty
 * assembled recording exists for the SAME session).
 *
 * Safety invariant: NEVER marks parts redundant if no verified non-empty
 * assembled recording exists for that session.
 */
export function findRedundantPartKeys(
  items: readonly MediaFileRecord[],
): { keys: string[]; bytes: number; sessionCount: number } {
  const assembledSessions = new Set<string>();
  for (const item of items) {
    const cls = classifyRecordingFile(item.key);
    const sid = cls.sessionId ?? item.sessionId?.toLowerCase();
    if (cls.role === "assembled" && item.size > 0 && sid) {
      assembledSessions.add(sid);
    }
  }

  const keys: string[] = [];
  const sessions = new Set<string>();
  let bytes = 0;

  for (const item of items) {
    const cls = classifyRecordingFile(item.key);
    if (cls.role !== "mic_part" && cls.role !== "recording_part") continue;
    const sid = cls.sessionId ?? item.sessionId?.toLowerCase();
    if (sid && assembledSessions.has(sid)) {
      keys.push(item.key);
      bytes += item.size;
      sessions.add(sid);
    }
  }

  return { keys, bytes, sessionCount: sessions.size };
}

/**
 * Group stored files by interview session (falling back to physical candidate
 * folder when no session ID can be derived), newest first, with ONE primary
 * playable audio item per session and collapsed recording parts.
 */
export function groupFilesBySession(
  items: readonly MediaFileRecord[],
  opts: { knownSessionIds?: ReadonlySet<string>; knownCandidateIds?: ReadonlySet<string> } = {},
): SessionMediaGroup[] {
  const map = new Map<string, SessionMediaGroup>();

  const ensureGroup = (groupKey: string, sessionId: string | null, item: MediaFileRecord): SessionMediaGroup => {
    let g = map.get(groupKey);
    if (!g) {
      const hasKnownDb =
        (sessionId && opts.knownSessionIds ? opts.knownSessionIds.has(sessionId) : false) ||
        (item.candidateId && opts.knownCandidateIds ? opts.knownCandidateIds.has(item.candidateId) : false);
      const orphan =
        opts.knownSessionIds || opts.knownCandidateIds
          ? !hasKnownDb
          : Boolean(item.orphan);

      g = {
        groupKey,
        sessionId,
        candidateName: item.candidateName || "Unknown Candidate",
        candidateEmail: item.candidateEmail,
        candidateId: item.candidateId,
        interviewId: item.interviewId,
        interviewTitle: item.interviewTitle,
        projectId: item.projectId,
        projectName: item.projectName,
        organizationId: item.organizationId,
        organizationName: item.organizationName,
        folderPrefix: item.folderPrefix,
        createdAt: item.createdAt,
        orphan,
        primaryAudio: null,
        assembledRecordings: [],
        micParts: [],
        recordingParts: [],
        transcriptBackups: [],
        images: [],
        cv: [],
        raw: [],
        redundantPartKeys: [],
        redundantPartBytes: 0,
        allAudioKeys: [],
        allKeys: [],
        totalFiles: 0,
        totalSizeBytes: 0,
      };
      map.set(groupKey, g);
    }
    return g;
  };

  for (const item of items) {
    const cls = classifyRecordingFile(item.key);
    const derivedSid = cls.sessionId ?? extractSessionIdFromKey(item.key) ?? item.sessionId?.toLowerCase() ?? null;
    const groupKey = derivedSid
      ? `session:${derivedSid}`
      : `folder:${item.folderPrefix ?? item.organizationId ?? "unassigned"}`;

    const g = ensureGroup(groupKey, derivedSid, item);

    // Enrich missing metadata from sibling items in the same session.
    if (!g.candidateEmail && item.candidateEmail) g.candidateEmail = item.candidateEmail;
    if ((!g.candidateName || g.candidateName === "Unknown Candidate") && item.candidateName) {
      g.candidateName = item.candidateName;
    }
    if (!g.candidateId && item.candidateId) g.candidateId = item.candidateId;
    if (!g.interviewTitle && item.interviewTitle) g.interviewTitle = item.interviewTitle;
    if (!g.interviewId && item.interviewId) g.interviewId = item.interviewId;
    if (!g.projectName && item.projectName) g.projectName = item.projectName;
    if (!g.projectId && item.projectId) g.projectId = item.projectId;
    if (!g.organizationName && item.organizationName) g.organizationName = item.organizationName;
    if (!g.organizationId && item.organizationId) g.organizationId = item.organizationId;
    if (!g.folderPrefix && item.folderPrefix) g.folderPrefix = item.folderPrefix;
    if (item.createdAt && (!g.createdAt || item.createdAt > g.createdAt)) {
      g.createdAt = item.createdAt;
    }

    const enriched: MediaFileRecord = {
      ...item,
      sessionId: derivedSid ?? item.sessionId,
      recordingRole: item.category === "recording" || cls.role !== "other" ? cls.role : undefined,
      partSeq: cls.part?.seq,
      partRunId: cls.part?.runId,
      partElapsedSec: cls.part?.elapsedSec,
    };

    g.totalFiles += 1;
    g.totalSizeBytes += item.size;
    g.allKeys.push(item.key);

    if (cls.role === "transcript_backup") {
      g.transcriptBackups.push(enriched);
    } else if (cls.role === "mic_part") {
      g.micParts.push(enriched);
      g.allAudioKeys.push(item.key);
    } else if (cls.role === "recording_part") {
      g.recordingParts.push(enriched);
      g.allAudioKeys.push(item.key);
    } else if (cls.role === "assembled" || cls.role === "other_audio") {
      g.assembledRecordings.push(enriched);
      g.allAudioKeys.push(item.key);
    } else if (item.category === "screenshot") {
      g.images.push(enriched);
    } else if (item.category === "resume") {
      g.cv.push(enriched);
    } else {
      g.raw.push(enriched);
    }
  }

  const out: SessionMediaGroup[] = [];
  for (const g of Array.from(map.values())) {
    g.micParts.sort(comparePartItems);
    g.recordingParts.sort(comparePartItems);
    g.assembledRecordings.sort((a, b) => {
      // Prefer largest non-empty assembled recording first, then newest.
      if (b.size !== a.size) return b.size - a.size;
      return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
    });
    g.images.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    g.cv.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    g.transcriptBackups.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

    // Primary audio selection: ONE audio per session.
    const fullAssembled = g.assembledRecordings.find((r) => r.size > 0);
    const micRun = g.sessionId
      ? selectBestContiguousRun(groupMicParts(g.micParts.map((p) => p.key), g.sessionId), "mic_part")
      : null;
    const recRun = g.sessionId
      ? selectBestContiguousRun(groupRecordingParts(g.recordingParts.map((p) => p.key), g.sessionId), "recording_part")
      : null;

    if (fullAssembled) {
      const mime = normalizeMediaMime(fullAssembled.key, fullAssembled.contentType);
      const ext = extFromKey(fullAssembled.key) || extForMediaMime(mime);
      const dlName = buildSessionAudioFilename({
        candidateName: g.candidateName,
        sessionId: g.sessionId ?? g.groupKey,
        ext,
      });
      const streamUrl = g.sessionId
        ? adminSessionAudioUrl(g.sessionId, { source: "assembled" })
        : adminFileStreamUrl(fullAssembled.key);
      const downloadUrl = g.sessionId
        ? adminSessionAudioUrl(g.sessionId, { source: "assembled", download: true, filename: dlName })
        : adminFileStreamUrl(fullAssembled.key, { download: true, filename: dlName });

      const micFallbackFilename =
        g.sessionId && micRun
          ? buildSessionAudioFilename({
              candidateName: g.candidateName,
              sessionId: g.sessionId,
              ext: micRun.ext,
              suffix: "mic",
            })
          : undefined;

      g.primaryAudio = {
        streamUrl,
        downloadUrl,
        downloadFilename: dlName,
        contentType: mime,
        sizeBytes: fullAssembled.size,
        source: fullAssembled.recordingRole === "assembled" ? "assembled" : "other_audio",
        objectKey: fullAssembled.key,
        ...(g.sessionId && micRun
          ? {
              micFallbackUrl: adminSessionAudioUrl(g.sessionId, { source: "mic" }),
              micFallbackDownloadUrl: adminSessionAudioUrl(g.sessionId, {
                source: "mic",
                download: true,
                filename: micFallbackFilename,
              }),
              micFallbackFilename,
              micFallbackPartCount: micRun.parts.length,
            }
          : {}),
      };

      // Mark parts redundant ONLY because a verified non-empty assembled recording exists.
      if (fullAssembled.recordingRole === "assembled") {
        const redundant = [...g.micParts, ...g.recordingParts];
        for (const p of redundant) {
          p.redundant = true;
          g.redundantPartKeys.push(p.key);
          g.redundantPartBytes += p.size;
        }
      }
    } else if (g.sessionId && (micRun || recRun)) {
      const chosen = micRun ?? recRun!;
      const partMap = new Map([...g.micParts, ...g.recordingParts].map((p) => [p.key, p]));
      const totalPartBytes = chosen.parts.reduce((sum, p) => sum + (partMap.get(p.key)?.size ?? 0), 0);
      const mime = normalizeMediaMime(`merged.${chosen.ext}`);
      const dlName = buildSessionAudioFilename({
        candidateName: g.candidateName,
        sessionId: g.sessionId,
        ext: chosen.ext,
      });

      g.primaryAudio = {
        streamUrl: adminSessionAudioUrl(g.sessionId, { source: "auto" }),
        downloadUrl: adminSessionAudioUrl(g.sessionId, { source: "auto", download: true, filename: dlName }),
        downloadFilename: dlName,
        contentType: mime,
        sizeBytes: totalPartBytes,
        source: chosen.kind === "mic_part" ? "merged_mic_parts" : "merged_recording_parts",
        partCount: chosen.parts.length,
        estimatedDurationSec: chosen.durationSec,
      };
    }

    out.push(g);
  }

  // Sort newest first.
  return out.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}
