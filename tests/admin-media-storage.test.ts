import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { evaluateAdminAccess } from "@/lib/admin-auth";
import {
  buildSessionAudioFilename,
  classifyRecordingFile,
  extractSessionIdFromKey,
  findRedundantPartKeys,
  groupFilesBySession,
  isInlineMediaMime,
  isValidAdminStorageKey,
  normalizeMediaMime,
  planMultipartRange,
  selectSessionPartsForPlayback,
  type MediaFileRecord,
} from "@/lib/admin-media";
import { buildStoreZip, crc32 } from "@/lib/zip-store";

const TMP_STORAGE = mkdtempSync(path.join(os.tmpdir(), "skillmark-admin-media-test-"));
process.env.STORAGE_DIR = TMP_STORAGE;
process.env.STORAGE_CAP_GATE = "off";
process.env.AUTH_SECRET = "test-secret-for-admin-media-0123456789";

test.after(() => {
  rmSync(TMP_STORAGE, { recursive: true, force: true });
});

const SID_A = "1a41de35-b952-4ab6-8369-111111111111";
const SID_B = "2b52ef46-c063-4bc7-9470-222222222222";
const SID_ORPHAN = "3c63fa57-d174-4cd8-a581-333333333333";

// ── 1. Content-Type mapping & normalization ─────────────────────────────────

test("normalizeMediaMime maps extensions and normalizes m4a/octet-stream safely", () => {
  assert.equal(normalizeMediaMime("recordings/micpart-1.webm", "application/octet-stream"), "audio/webm");
  assert.equal(normalizeMediaMime("recordings/recording-1.mp4", ""), "audio/mp4");
  assert.equal(normalizeMediaMime("recordings/clip.m4a", "audio/m4a"), "audio/mp4");
  assert.equal(normalizeMediaMime("recordings/clip.m4a", "audio/x-m4a"), "audio/mp4");
  assert.equal(normalizeMediaMime("recordings/video.webm", "video/webm;codecs=vp9,opus"), "video/webm");
  assert.equal(normalizeMediaMime("images/shot.jpg", null), "image/jpeg");
  assert.equal(normalizeMediaMime("recordings/transcript-backup-1.json", undefined), "application/json");
  // Active content types must never be served inline
  assert.equal(normalizeMediaMime("images/evil.svg", "image/svg+xml"), "application/octet-stream");
  assert.equal(normalizeMediaMime("images/evil.html", "text/html"), "application/octet-stream");
  assert.equal(isInlineMediaMime("audio/webm"), true);
  assert.equal(isInlineMediaMime("audio/mp4"), true);
  assert.equal(isInlineMediaMime("application/json"), false);
  assert.equal(isInlineMediaMime("application/octet-stream"), false);
});

// ── 2. Merge order & contiguous run selection ───────────────────────────────

test("selectSessionPartsForPlayback orders micpart chunks by seq and picks best contiguous run", () => {
  const keys = [
    // Out-of-order chunks for run 1700000000200
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000200-00002-000030.webm`,
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000200-00000-000010.webm`,
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000200-00001-000020.webm`,
    // Shorter earlier run 1700000000100
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000100-00000-000008.webm`,
    // Run 1700000000300 missing seq=0 (unplayable without EBML header) — must NOT be picked
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000300-00001-000090.webm`,
    // Different session — must be ignored
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_B}-1700000000400-00000-000200.webm`,
  ];

  const selected = selectSessionPartsForPlayback(keys, SID_A, "mic");
  assert.ok(selected);
  assert.equal(selected.kind, "mic_part");
  assert.equal(selected.runId, 1700000000200);
  assert.equal(selected.ext, "webm");
  assert.deepEqual(
    selected.parts.map((p) => p.seq),
    [0, 1, 2],
  );
  assert.equal(selected.durationSec, 30);
});

// ── 3. Multi-part Range math & Content-Length sum ───────────────────────────

test("planMultipartRange computes exact full 200, cross-part 206, suffix, open-ended, and 416", () => {
  const parts = [
    { key: "p0", size: 100 },
    { key: "p1", size: 50 },
    { key: "p2", size: 80 },
  ]; // total = 230

  const full = planMultipartRange(parts, null);
  assert.equal(full.status, 200);
  assert.equal(full.contentLength, 230);
  assert.deepEqual(full.slices, [
    { key: "p0", start: 0, end: 99 },
    { key: "p1", start: 0, end: 49 },
    { key: "p2", start: 0, end: 79 },
  ]);

  // Cross-part range spanning end of p0, all of p1, start of p2
  const cross = planMultipartRange(parts, "bytes=80-169");
  assert.equal(cross.status, 206);
  assert.equal(cross.contentLength, 90);
  assert.equal(cross.contentRange, "bytes 80-169/230");
  assert.deepEqual(cross.slices, [
    { key: "p0", start: 80, end: 99 },
    { key: "p1", start: 0, end: 49 },
    { key: "p2", start: 0, end: 19 },
  ]);

  // Suffix range (last 30 bytes of p2)
  const suffix = planMultipartRange(parts, "bytes=-30");
  assert.equal(suffix.status, 206);
  assert.equal(suffix.contentLength, 30);
  assert.equal(suffix.contentRange, "bytes 200-229/230");
  assert.deepEqual(suffix.slices, [{ key: "p2", start: 50, end: 79 }]);

  // Open-ended range starting inside p1
  const open = planMultipartRange(parts, "bytes=120-");
  assert.equal(open.status, 206);
  assert.equal(open.contentLength, 110);
  assert.equal(open.contentRange, "bytes 120-229/230");
  assert.deepEqual(open.slices, [
    { key: "p1", start: 20, end: 49 },
    { key: "p2", start: 0, end: 79 },
  ]);

  // Unsatisfiable range -> 416
  const bad = planMultipartRange(parts, "bytes=500-");
  assert.equal(bad.status, 416);
  assert.equal(bad.contentRange, "bytes */230");
});

// ── 4. End-to-end multipart streaming over disk files ───────────────────────

test("streamMultipartPartsResponse streams parts back-to-back with Content-Type, Content-Length sum, and 206 Range", async () => {
  const { writeLocalObject, statLocalObject } = await import("@/lib/storage");
  const { streamMultipartPartsResponse } = await import("@/lib/admin-media-server");

  const k0 = `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000500-00000-000010.webm`;
  const k1 = `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000500-00001-000020.webm`;
  const k2 = `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000500-00002-000030.webm`;

  const b0 = Buffer.from("AAAA_HEADER_0000"); // 16 bytes
  const b1 = Buffer.from("BBBB_CLUSTER_111111"); // 19 bytes
  const b2 = Buffer.from("CCCC_TAIL_222"); // 13 bytes
  const expected = Buffer.concat([b0, b1, b2]); // 48 bytes

  await writeLocalObject(k0, b0, "audio/webm");
  await writeLocalObject(k1, b1, "audio/webm");
  await writeLocalObject(k2, b2, "audio/webm");

  const parts = await Promise.all(
    [k0, k1, k2].map(async (k) => {
      const st = (await statLocalObject(k))!;
      return { key: k, size: st.size, fullPath: st.fullPath };
    }),
  );

  // Full stream (200)
  const fullRes = await streamMultipartPartsResponse({
    parts,
    contentType: "audio/webm",
    keyOrFilename: "dewashish-1a41de35-recording.webm",
    rangeHeader: null,
    method: "GET",
  });
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.headers.get("content-type"), "audio/webm");
  assert.equal(fullRes.headers.get("content-length"), String(expected.length));
  assert.equal(fullRes.headers.get("accept-ranges"), "bytes");
  assert.equal(fullRes.headers.get("content-disposition"), null);
  assert.deepEqual(Buffer.from(await fullRes.arrayBuffer()), expected);

  // Cross-part Range (206) spanning b0 -> b1 -> b2
  const rangeRes = await streamMultipartPartsResponse({
    parts,
    contentType: "audio/webm",
    keyOrFilename: "dewashish-1a41de35-recording.webm",
    rangeHeader: "bytes=10-40",
    method: "GET",
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("content-range"), `bytes 10-40/${expected.length}`);
  assert.equal(rangeRes.headers.get("content-length"), "31");
  assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), expected.subarray(10, 41));

  // Download mode sets Content-Disposition with clean filename
  const dlRes = await streamMultipartPartsResponse({
    parts,
    contentType: "audio/webm",
    keyOrFilename: "dewashish-1a41de35-recording.webm",
    rangeHeader: null,
    method: "HEAD",
    download: true,
    downloadFilename: buildSessionAudioFilename({ candidateName: "Dewashish Kumar", sessionId: SID_A, ext: "webm" }),
  });
  assert.equal(dlRes.status, 200);
  assert.equal(
    dlRes.headers.get("content-disposition"),
    'attachment; filename="dewashish-kumar-1a41de35-recording.webm"',
  );
  assert.equal(dlRes.headers.get("content-length"), String(expected.length));
});

// ── 5. /api/files MIME fallback fix ─────────────────────────────────────────

test("/api/files normalizes missing/octet-stream content-type on local disk reads", async () => {
  const { writeLocalObject, signFileToken } = await import("@/lib/storage");
  const { GET, HEAD } = await import("@/app/api/files/[bucket]/[...path]/route");

  const key = `orgs/o/projects/p/candidates/c/recordings/recording-${SID_A}.m4a`;
  const data = Buffer.from("0123456789abcdef");
  await writeLocalObject(key, data, "application/octet-stream");
  const token = await signFileToken("files", key, 60);
  const url = `http://app.test/api/files/files/${key}?token=${token}`;
  const params = { bucket: "files", path: key.split("/") };

  const getRes = await GET(new Request(url), { params });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("content-type"), "audio/mp4");
  assert.equal(getRes.headers.get("content-disposition"), null);

  const headRes = await HEAD(new Request(url, { method: "HEAD" }), { params });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("content-type"), "audio/mp4");
  assert.equal(headRes.headers.get("accept-ranges"), "bytes");
});

// ── 6. Grouping, sorting, ONE audio per session, JSON backup separation ─────

function makeRecord(overrides: Partial<MediaFileRecord> & { key: string; size: number }): MediaFileRecord {
  const name = overrides.key.split("/").pop() ?? "file";
  return {
    id: overrides.key,
    name,
    category: "recording",
    signedUrl: "",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

test("groupFilesBySession creates ONE audio per session, prefers assembled, keeps micparts collapsed, excludes JSON backup from audio", () => {
  const items: MediaFileRecord[] = [
    // Session A (older): has assembled mp4 + 2 micparts + transcript-backup JSON + screenshot
    makeRecord({
      key: `orgs/o/projects/p/candidates/c1/recordings/micpart-${SID_A}-1700000000100-00001-000020.webm`,
      size: 2000,
      candidateName: "Dewashish",
      createdAt: "2026-12-01T09:00:20.000Z",
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c1/recordings/micpart-${SID_A}-1700000000100-00000-000010.webm`,
      size: 1500,
      candidateName: "Dewashish",
      createdAt: "2026-12-01T09:00:10.000Z",
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c1/recordings/recording-${SID_A}.mp4`,
      size: 9000,
      contentType: "audio/mp4",
      candidateName: "Dewashish",
      createdAt: "2026-12-01T09:05:00.000Z",
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c1/recordings/transcript-backup-${SID_A}-1700000.json`,
      size: 400,
      category: "raw",
      contentType: "application/json",
      candidateName: "Dewashish",
      createdAt: "2026-12-01T09:05:05.000Z",
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c1/images/shot.jpg`,
      size: 3000,
      category: "screenshot",
      contentType: "image/jpeg",
      sessionId: SID_A,
      candidateName: "Dewashish",
      createdAt: "2026-12-01T09:02:00.000Z",
    }),
    // Session B (newer): ONLY micparts (no assembled recording yet)
    makeRecord({
      key: `orgs/o/projects/p/candidates/c2/recordings/micpart-${SID_B}-1700000000200-00000-000010.webm`,
      size: 1200,
      candidateName: "Asha",
      createdAt: "2026-12-02T11:00:10.000Z",
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c2/recordings/micpart-${SID_B}-1700000000200-00001-000020.webm`,
      size: 1300,
      candidateName: "Asha",
      createdAt: "2026-12-02T11:00:20.000Z",
    }),
    // Orphan session C: session no longer in DB
    makeRecord({
      key: `orgs/o/projects/p/candidates/session-${SID_ORPHAN}/recordings/micpart-${SID_ORPHAN}-1700000000300-00000-000010.webm`,
      size: 800,
      createdAt: "2026-11-28T08:00:00.000Z",
    }),
  ];

  const groups = groupFilesBySession(items, {
    knownSessionIds: new Set([SID_A, SID_B]),
  });

  // Sorted newest first: B (Dec 2) -> A (Dec 1) -> Orphan (Nov 28)
  assert.deepEqual(
    groups.map((g) => g.sessionId),
    [SID_B, SID_A, SID_ORPHAN],
  );

  const gB = groups[0];
  assert.equal(gB.orphan, false);
  assert.ok(gB.primaryAudio);
  assert.equal(gB.primaryAudio.source, "merged_mic_parts");
  assert.equal(gB.primaryAudio.sizeBytes, 2500);
  assert.equal(gB.primaryAudio.partCount, 2);
  assert.equal(gB.primaryAudio.contentType, "audio/webm");
  // NEVER mark sole copy redundant!
  assert.equal(gB.redundantPartKeys.length, 0);

  const gA = groups[1];
  assert.equal(gA.orphan, false);
  assert.ok(gA.primaryAudio);
  assert.equal(gA.primaryAudio.source, "assembled");
  assert.equal(gA.primaryAudio.contentType, "audio/mp4");
  assert.ok(gA.primaryAudio.micFallbackUrl?.includes("source=mic"));
  assert.equal(gA.micParts.length, 2);
  // Ordered by seq (0 then 1)
  assert.deepEqual(
    gA.micParts.map((p) => p.partSeq),
    [0, 1],
  );
  // Transcript backup JSON is separated from audio
  assert.equal(gA.transcriptBackups.length, 1);
  assert.equal(gA.assembledRecordings.length, 1);
  // Redundant micparts flagged ONLY for session A (has assembled recording)
  assert.equal(gA.redundantPartKeys.length, 2);
  assert.equal(gA.redundantPartBytes, 3500);

  const gOrphan = groups[2];
  assert.equal(gOrphan.orphan, true);
  assert.equal(gOrphan.redundantPartKeys.length, 0);
});

// ── 7. Redundant-part safety invariant ──────────────────────────────────────

test("findRedundantPartKeys never flags parts when no non-empty assembled recording exists", () => {
  const items: MediaFileRecord[] = [
    // Zero-byte assembled recording must NOT make parts redundant
    makeRecord({
      key: `orgs/o/projects/p/candidates/c/recordings/recording-${SID_A}.mp4`,
      size: 0,
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_A}-1700000000001-00000-000010.webm`,
      size: 5000,
    }),
    // Valid assembled recording on SID_B -> its parts ARE redundant
    makeRecord({
      key: `orgs/o/projects/p/candidates/c/recordings/recording-${SID_B}.webm`,
      size: 12000,
    }),
    makeRecord({
      key: `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_B}-1700000000001-00000-000010.webm`,
      size: 4000,
    }),
  ];

  const res = findRedundantPartKeys(items);
  assert.equal(res.sessionCount, 1);
  assert.equal(res.bytes, 4000);
  assert.deepEqual(res.keys, [
    `orgs/o/projects/p/candidates/c/recordings/micpart-${SID_B}-1700000000001-00000-000010.webm`,
  ]);
});

// ── 8. Path traversal guard ─────────────────────────────────────────────────

test("isValidAdminStorageKey blocks traversal, NUL, backslash, and sidecar/temp keys", () => {
  assert.equal(isValidAdminStorageKey("orgs/o/projects/p/candidates/c/recordings/a.webm"), true);
  assert.equal(isValidAdminStorageKey("../etc/passwd"), false);
  assert.equal(isValidAdminStorageKey("orgs/o/../../etc/passwd"), false);
  assert.equal(isValidAdminStorageKey("orgs/o/%2e%2e/secret"), false);
  assert.equal(isValidAdminStorageKey("orgs/o\\evil.webm"), false);
  assert.equal(isValidAdminStorageKey("orgs/o/a.webm\0.jpg"), false);
  assert.equal(isValidAdminStorageKey("orgs/o/a.webm.meta"), false);
  assert.equal(isValidAdminStorageKey("orgs/o/a.webm.part-123-456"), false);
  assert.equal(isValidAdminStorageKey(""), false);
});

// ── 9. Delete / admin route authorization ───────────────────────────────────

test("evaluateAdminAccess requires authenticated platform superadmin (401 / 403 / allowed)", () => {
  assert.deepEqual(evaluateAdminAccess(null, false), {
    allowed: false,
    status: 401,
    error: "Unauthorized",
  });
  assert.deepEqual(evaluateAdminAccess({ id: "user-1", email: "user@example.com" }, false), {
    allowed: false,
    status: 403,
    error: "Forbidden",
  });
  assert.deepEqual(evaluateAdminAccess({ id: "admin-1", email: "admin@example.com" }, true), {
    allowed: true,
  });
});

// ── 10. Classification & session ID extraction + ZIP store ──────────────────

test("classifyRecordingFile and extractSessionIdFromKey handle all naming formats", () => {
  assert.equal(
    classifyRecordingFile(`orgs/o/recordings/transcript-backup-${SID_A}-1700.json`).role,
    "transcript_backup",
  );
  assert.equal(
    classifyRecordingFile(`orgs/o/recordings/recording-${SID_A}.mp4`).role,
    "assembled",
  );
  assert.equal(
    extractSessionIdFromKey(`orgs/o/projects/p/candidates/session-${SID_A}/images/shot.jpg`),
    SID_A,
  );
});

test("buildStoreZip produces valid ZIP structure with PK signatures and CRC32", () => {
  const payload = Buffer.from("hello skillmark audio");
  const zip = buildStoreZip([
    { name: "audio/test.webm", data: payload },
    { name: "../escaped/shot.jpg", data: Buffer.from([0xff, 0xd8, 0xff]) },
  ]);
  // Local file header signature PK\x03\x04
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  // CRC32 at offset 14
  assert.equal(zip.readUInt32LE(14), crc32(payload));
  // EOCD signature PK\x05\x06 at end - 22
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  // Entry count = 2
  assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  // Traversal segment sanitized
  assert.ok(!zip.toString("utf8").includes(".."));
});
