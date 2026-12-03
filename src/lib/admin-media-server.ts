/**
 * Server-side admin media streaming:
 * - Single-object streaming with normalized MIME, Range/206, optional download
 * - Multi-part chunk concatenation stream with exact Content-Length & Range/206
 * - Optional ffmpeg remux cache (when ffmpeg is installed) for accurate
 *   duration & seeking on WebM MediaRecorder chunks, with transparent fallback
 *   to pure byte concatenation.
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import {
  buildSessionAudioFilename,
  classifyRecordingFile,
  extForMediaMime,
  extFromKey,
  extractSessionIdFromKey,
  isInlineMediaMime,
  isValidAdminStorageKey,
  normalizeMediaMime,
  planMultipartRange,
  sanitizeDownloadFilename,
  selectSessionPartsForPlayback,
  type PartSlice,
  type PartWithSize,
} from "@/lib/admin-media";
import { parseRangeHeader } from "@/lib/http-range";
import { getLegacyS3Object, isLegacyS3Enabled } from "@/lib/legacy-s3";
import { createLogger } from "@/lib/logger";
import { resolveSessionMediaTarget } from "@/lib/recording-parts-server";
import {
  listAllObjects,
  listObjectKeys,
  openLocalObjectStream,
  statLocalObject,
  storage,
} from "@/lib/storage";
import { supabaseAdmin } from "@/lib/supabase/admin";

const log = createLogger("admin-media");

/** Read an object's bytes from local disk (with legacy S3 fallback via storage.download). */
export async function readStoredBytes(objKey: string): Promise<Buffer> {
  const { data, error } = await storage.from("files").download(objKey);
  if (error || !data) {
    throw new Error(error?.message || `Could not read ${objKey}`);
  }
  return Buffer.from(await data.arrayBuffer());
}

// ── ffmpeg availability & remux cache ───────────────────────────────────────

let ffmpegAvailable: boolean | null = null;
export function hasFfmpegBinary(): boolean {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }
  return ffmpegAvailable;
}

const REMUX_CACHE_DIR = path.join(os.tmpdir(), "skillmark-admin-audio-cache");
const REMUX_MAX_TOTAL_BYTES = 80 * 1024 * 1024; // 80 MB safety cap
const REMUX_TTL_MS = 30 * 60 * 1000;
const remuxInFlight = new Map<string, Promise<string | null>>();

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("ffmpeg", ["-y", "-loglevel", "error", ...args], { timeout: 60_000 }, (err, _out, stderr) => {
      if (err) reject(new Error(stderr?.trim() || err.message));
      else resolve();
    });
  });
}

async function pruneOldRemuxFiles(): Promise<void> {
  try {
    const names = await fs.readdir(REMUX_CACHE_DIR);
    const cutoff = Date.now() - REMUX_TTL_MS;
    await Promise.all(
      names.map(async (name) => {
        const full = path.join(REMUX_CACHE_DIR, name);
        const st = await fs.stat(full).catch(() => null);
        if (st && st.mtimeMs < cutoff) {
          await fs.rm(full, { force: true }).catch(() => {});
        }
      }),
    );
  } catch {
    /* cache dir not created yet */
  }
}

/**
 * Optionally remux concatenated MediaRecorder chunks with ffmpeg (`-c copy`)
 * into a cached temp file so `<audio>` receives a proper Duration header and
 * clean seeking. Returns null if ffmpeg is absent, disabled, or fails (caller
 * falls back to direct multi-part byte streaming).
 */
async function getOrRemuxPartsFile(
  sessionId: string,
  ext: string,
  parts: readonly { key: string; size: number }[],
): Promise<string | null> {
  if (!hasFfmpegBinary()) return null;
  const totalBytes = parts.reduce((s, p) => s + p.size, 0);
  if (totalBytes <= 0 || totalBytes > REMUX_MAX_TOTAL_BYTES) return null;

  const fingerprint = createHash("sha1")
    .update(sessionId)
    .update(":")
    .update(parts.map((p) => `${p.key}:${p.size}`).join("|"))
    .digest("hex")
    .slice(0, 16);

  const safeExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "webm";
  const outPath = path.join(REMUX_CACHE_DIR, `${fingerprint}.${safeExt}`);

  const existing = await fs.stat(outPath).catch(() => null);
  if (existing && existing.size > 0 && Date.now() - existing.mtimeMs < REMUX_TTL_MS) {
    return outPath;
  }

  const inflight = remuxInFlight.get(outPath);
  if (inflight) return inflight;

  const work = (async (): Promise<string | null> => {
    const tmpIn = path.join(REMUX_CACHE_DIR, `${fingerprint}.in.${safeExt}`);
    const tmpOut = path.join(REMUX_CACHE_DIR, `${fingerprint}.tmp.${safeExt}`);
    try {
      await fs.mkdir(REMUX_CACHE_DIR, { recursive: true });
      const buffers: Buffer[] = [];
      for (const p of parts) {
        buffers.push(await readStoredBytes(p.key));
      }
      await fs.writeFile(tmpIn, Buffer.concat(buffers));
      const extraArgs = safeExt === "webm" ? [] : ["-movflags", "+faststart"];
      await runFfmpeg(["-i", tmpIn, "-vn", "-c", "copy", ...extraArgs, tmpOut]);
      const st = await fs.stat(tmpOut).catch(() => null);
      if (!st || st.size === 0) {
        await fs.rm(tmpOut, { force: true }).catch(() => {});
        return null;
      }
      await fs.rename(tmpOut, outPath);
      void pruneOldRemuxFiles();
      return outPath;
    } catch (err) {
      log.warn(`ffmpeg remux fallback for ${sessionId}: ${err instanceof Error ? err.message.slice(0, 160) : err}`);
      await fs.rm(tmpOut, { force: true }).catch(() => {});
      return null;
    } finally {
      await fs.rm(tmpIn, { force: true }).catch(() => {});
    }
  })();

  remuxInFlight.set(outPath, work);
  void work.finally(() => {
    if (remuxInFlight.get(outPath) === work) remuxInFlight.delete(outPath);
  });
  return work;
}

// ── Response header builder & local/multipart streamers ─────────────────────

export function buildMediaResponseHeaders(opts: {
  keyOrFilename: string;
  contentType: string;
  download?: boolean;
  downloadFilename?: string;
}): Record<string, string> {
  const mime = normalizeMediaMime(opts.keyOrFilename, opts.contentType);
  const inline = !opts.download && isInlineMediaMime(mime);
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
  if (opts.download || !inline) {
    const fallback = opts.keyOrFilename.split("/").pop() || "download";
    const filename = sanitizeDownloadFilename(opts.downloadFilename || fallback);
    headers["Content-Disposition"] = `attachment; filename="${filename}"`;
  }
  return headers;
}

/**
 * Stream a local file path on disk with full HTTP Range (200 / 206 / 416)
 * support. Used both for stored objects and remuxed audio cache files.
 */
export async function streamDiskFileResponse(opts: {
  fullPath: string;
  size: number;
  headers: Record<string, string>;
  rangeHeader: string | null;
  method: "GET" | "HEAD";
}): Promise<NextResponse> {
  const range = parseRangeHeader(opts.rangeHeader, opts.size);
  if (range === "invalid") {
    return new NextResponse(null, {
      status: 416,
      headers: { ...opts.headers, "Content-Range": `bytes */${opts.size}` },
    });
  }

  if (range) {
    const len = range.end - range.start + 1;
    const body =
      opts.method === "HEAD"
        ? null
        : (Readable.toWeb(createReadStream(opts.fullPath, range)) as ReadableStream);
    return new NextResponse(body, {
      status: 206,
      headers: {
        ...opts.headers,
        "Content-Length": String(len),
        "Content-Range": `bytes ${range.start}-${range.end}/${opts.size}`,
      },
    });
  }

  const body =
    opts.method === "HEAD"
      ? null
      : (Readable.toWeb(createReadStream(opts.fullPath)) as ReadableStream);
  return new NextResponse(body, {
    status: 200,
    headers: {
      ...opts.headers,
      "Content-Length": String(opts.size),
    },
  });
}

/**
 * Stream a single object key from STORAGE_DIR (with legacy S3 fallback).
 */
export async function streamStoredObjectResponse(opts: {
  objKey: string;
  rangeHeader: string | null;
  method: "GET" | "HEAD";
  download?: boolean;
  downloadFilename?: string;
}): Promise<NextResponse> {
  if (!isValidAdminStorageKey(opts.objKey)) {
    return NextResponse.json({ error: "Invalid storage key" }, { status: 400 });
  }

  const file = await statLocalObject(opts.objKey);
  if (file) {
    const headers = buildMediaResponseHeaders({
      keyOrFilename: opts.objKey,
      contentType: file.contentType,
      download: opts.download,
      downloadFilename: opts.downloadFilename,
    });
    return streamDiskFileResponse({
      fullPath: file.fullPath,
      size: file.size,
      headers,
      rangeHeader: opts.rangeHeader,
      method: opts.method,
    });
  }

  if (isLegacyS3Enabled()) {
    try {
      const upstream = await getLegacyS3Object(opts.objKey, {
        method: opts.method,
        range: opts.rangeHeader,
      });
      if (upstream) {
        const headers = buildMediaResponseHeaders({
          keyOrFilename: opts.objKey,
          contentType: upstream.headers.get("content-type") || "application/octet-stream",
          download: opts.download,
          downloadFilename: opts.downloadFilename,
        });
        for (const h of ["content-length", "content-range"] as const) {
          const v = upstream.headers.get(h);
          if (v) headers[h === "content-length" ? "Content-Length" : "Content-Range"] = v;
        }
        return new NextResponse(opts.method === "HEAD" ? null : upstream.body, {
          status: upstream.status,
          headers,
        });
      }
    } catch (err) {
      log.error(`Legacy S3 read failed for ${opts.objKey}:`, err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "Storage unavailable" }, { status: 502 });
    }
  }

  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

/**
 * Build a ReadableStream that streams byte slices across multiple storage
 * objects back-to-back in order.
 */
export function createMultipartWebStream(
  slices: readonly PartSlice[],
  openSlice: (slice: PartSlice) => Promise<AsyncIterable<Uint8Array> | Buffer>,
): ReadableStream<Uint8Array> {
  async function* gen() {
    for (const slice of slices) {
      const src = await openSlice(slice);
      if (Buffer.isBuffer(src)) {
        yield new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
      } else {
        for await (const chunk of src) {
          yield chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        }
      }
    }
  }
  return Readable.toWeb(Readable.from(gen())) as ReadableStream<Uint8Array>;
}

/**
 * Stream concatenated part files directly with Range/206 support (pure
 * concatenation, no ffmpeg required). Exported so tests can verify exact
 * HTTP status, Content-Type, Content-Length, Content-Range, and bytes.
 */
export async function streamMultipartPartsResponse(opts: {
  parts: readonly (PartWithSize & { fullPath?: string })[];
  contentType: string;
  keyOrFilename: string;
  rangeHeader: string | null;
  method: "GET" | "HEAD";
  download?: boolean;
  downloadFilename?: string;
}): Promise<NextResponse> {
  const headers = buildMediaResponseHeaders({
    keyOrFilename: opts.keyOrFilename,
    contentType: opts.contentType,
    download: opts.download,
    downloadFilename: opts.downloadFilename,
  });

  const plan = planMultipartRange(opts.parts, opts.rangeHeader);
  if (plan.status === 416) {
    return new NextResponse(null, {
      status: 416,
      headers: { ...headers, "Content-Range": plan.contentRange },
    });
  }

  const pathByKey = new Map(opts.parts.map((p) => [p.key, p.fullPath]));
  const openSlice = async (slice: PartSlice) => {
    const fp = pathByKey.get(slice.key);
    if (fp) {
      return openLocalObjectStream(fp, { start: slice.start, end: slice.end });
    }
    const buf = await readStoredBytes(slice.key);
    return buf.subarray(slice.start, slice.end + 1);
  };

  const outHeaders: Record<string, string> = {
    ...headers,
    "Content-Length": String(plan.contentLength),
  };
  if (plan.status === 206) {
    outHeaders["Content-Range"] = plan.contentRange;
  }

  const body = opts.method === "HEAD" ? null : createMultipartWebStream(plan.slices, openSlice);
  return new NextResponse(body, { status: plan.status, headers: outHeaders });
}

// ── Session media discovery & single-audio resolution ───────────────────────

export type ResolvedSessionFiles = {
  sessionId: string;
  candidateName: string | null;
  prefix: string | null;
  audioRecordingUrl: string | null;
  keys: { key: string; size: number; fullPath?: string }[];
};

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidSessionUuid(sessionId: string): boolean {
  return SESSION_ID_RE.test(sessionId);
}

/**
 * Find all storage files belonging to `sessionId`.
 * Checks the DB session prefix first (fast path); falls back to scanning
 * storage keys for orphaned sessions whose DB row was removed.
 */
export async function resolveAdminSessionFiles(sessionId: string): Promise<ResolvedSessionFiles> {
  const sid = sessionId.toLowerCase();
  let candidateName: string | null = null;
  let prefix: string | null = null;
  let audioRecordingUrl: string | null = null;
  const candidateKeys = new Set<string>();

  try {
    const target = await resolveSessionMediaTarget(sid);
    if (target) {
      prefix = target.prefix;
      audioRecordingUrl = target.audioRecordingUrl;
      const [recKeys, imgKeys, cvKeys] = await Promise.all([
        listObjectKeys(`${target.prefix}/recordings`),
        listObjectKeys(`${target.prefix}/images`),
        listObjectKeys(`${target.prefix}/CV`),
      ]);
      for (const k of [...recKeys, ...imgKeys, ...cvKeys]) {
        // When a candidate has multiple sessions in the same folder, include
        // files tied to this sessionId plus folder-level CVs/images without another session UUID.
        const extracted = extractSessionIdFromKey(k);
        if (!extracted || extracted === sid) {
          candidateKeys.add(k);
        }
      }
      if (audioRecordingUrl && isValidAdminStorageKey(audioRecordingUrl)) {
        candidateKeys.add(audioRecordingUrl);
      }

      const [{ data: sess }, { data: cand }] = await Promise.all([
        supabaseAdmin.from("sessions").select("participantName").eq("id", sid).maybeSingle(),
        supabaseAdmin.from("candidates").select("name").eq("sessionId", sid).maybeSingle(),
      ]);
      candidateName = (cand?.name as string | undefined) || (sess?.participantName as string | undefined) || null;
    }
  } catch (err) {
    log.warn(`DB lookup skipped for session ${sid}: ${err instanceof Error ? err.message : err}`);
  }

  // Fallback for orphaned sessions or legacy key paths: scan storage index for keys containing this session UUID.
  if (candidateKeys.size === 0) {
    const all = await listAllObjects();
    for (const obj of all) {
      if (extractSessionIdFromKey(obj.key) === sid) {
        candidateKeys.add(obj.key);
      }
    }
  }

  const keys: { key: string; size: number; fullPath?: string }[] = [];
  for (const k of Array.from(candidateKeys)) {
    const st = await statLocalObject(k);
    if (st) {
      keys.push({ key: k, size: st.size, fullPath: st.fullPath });
    } else if (isLegacyS3Enabled()) {
      // Legacy S3 object without local copy: size unknown until read, still list it.
      keys.push({ key: k, size: 1 });
    }
  }

  return { sessionId: sid, candidateName, prefix, audioRecordingUrl, keys };
}

/**
 * Serve the single playable audio for an interview session:
 * - `source=auto` (default): prefers complete assembled `recording-*` if present
 *   and non-empty, otherwise merges `micpart-*` (or fallback `part-*`).
 * - `source=assembled`: serves the assembled recording only.
 * - `source=mic`: serves the merged candidate-only `micpart-*` track.
 */
export async function streamAdminSessionAudio(opts: {
  sessionId: string;
  source: "auto" | "assembled" | "mic";
  rangeHeader: string | null;
  method: "GET" | "HEAD";
  download?: boolean;
  requestedFilename?: string | null;
  allowFfmpegRemux?: boolean;
}): Promise<NextResponse> {
  if (!isValidSessionUuid(opts.sessionId)) {
    return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
  }

  const resolved = await resolveAdminSessionFiles(opts.sessionId);
  const allKeys = resolved.keys;
  if (!allKeys.length) {
    return NextResponse.json({ error: "No audio found for session" }, { status: 404 });
  }

  const assembled = allKeys
    .filter((f) => {
      const cls = classifyRecordingFile(f.key);
      return (cls.role === "assembled" || cls.role === "other_audio") && f.size > 0;
    })
    .sort((a, b) => b.size - a.size);

  // Also accept session.audioRecordingUrl directly if present and non-empty.
  const linkedAssembled =
    resolved.audioRecordingUrl
      ? allKeys.find((f) => f.key === resolved.audioRecordingUrl && f.size > 0)
      : undefined;
  const primaryAssembled = linkedAssembled ?? assembled[0] ?? null;

  if (opts.source === "assembled" || (opts.source === "auto" && primaryAssembled)) {
    if (!primaryAssembled) {
      return NextResponse.json({ error: "Assembled recording not found" }, { status: 404 });
    }
    const mime = normalizeMediaMime(primaryAssembled.key);
    const ext = extFromKey(primaryAssembled.key) || extForMediaMime(mime);
    const dlName =
      opts.requestedFilename ||
      buildSessionAudioFilename({
        candidateName: resolved.candidateName,
        sessionId: resolved.sessionId,
        ext,
      });
    return streamStoredObjectResponse({
      objKey: primaryAssembled.key,
      rangeHeader: opts.rangeHeader,
      method: opts.method,
      download: opts.download,
      downloadFilename: dlName,
    });
  }

  // Merge micpart-* (or fallback part-* when source=auto).
  const selected = selectSessionPartsForPlayback(
    allKeys.map((f) => f.key),
    resolved.sessionId,
    "mic",
  );
  if (!selected || (opts.source === "mic" && selected.kind !== "mic_part")) {
    return NextResponse.json({ error: "No playable recording parts found" }, { status: 404 });
  }

  const metaByKey = new Map(allKeys.map((f) => [f.key, f]));
  const orderedParts = selected.parts
    .map((p) => metaByKey.get(p.key))
    .filter((x): x is { key: string; size: number; fullPath?: string } => Boolean(x && x.size > 0));

  if (!orderedParts.length) {
    return NextResponse.json({ error: "Recording parts are empty" }, { status: 404 });
  }

  const mime = normalizeMediaMime(`merged.${selected.ext}`);
  const dlName =
    opts.requestedFilename ||
    buildSessionAudioFilename({
      candidateName: resolved.candidateName,
      sessionId: resolved.sessionId,
      ext: selected.ext,
      suffix: opts.source === "mic" ? "mic" : undefined,
    });

  // Try ffmpeg remux for exact duration & seek when available.
  if (opts.allowFfmpegRemux !== false) {
    const remuxPath = await getOrRemuxPartsFile(resolved.sessionId, selected.ext, orderedParts);
    if (remuxPath) {
      const st = await fs.stat(remuxPath).catch(() => null);
      if (st && st.size > 0) {
        const headers = buildMediaResponseHeaders({
          keyOrFilename: dlName,
          contentType: mime,
          download: opts.download,
          downloadFilename: dlName,
        });
        return streamDiskFileResponse({
          fullPath: remuxPath,
          size: st.size,
          headers,
          rangeHeader: opts.rangeHeader,
          method: opts.method,
        });
      }
    }
  }

  // Fallback: pure back-to-back chunk streaming with exact Content-Length & Range/206.
  return streamMultipartPartsResponse({
    parts: orderedParts,
    contentType: mime,
    keyOrFilename: dlName,
    rangeHeader: opts.rangeHeader,
    method: opts.method,
    download: opts.download,
    downloadFilename: dlName,
  });
}
