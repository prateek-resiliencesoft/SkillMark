import { NextResponse } from "next/server";
import { requireAdminApiAuth } from "@/lib/admin-auth";
import {
  buildSessionAudioFilename,
  classifyRecordingFile,
  extFromKey,
  sanitizeDownloadFilename,
  selectSessionPartsForPlayback,
} from "@/lib/admin-media";
import {
  isValidSessionUuid,
  readStoredBytes,
  resolveAdminSessionFiles,
} from "@/lib/admin-media-server";
import { buildStoreZip, type ZipEntryInput } from "@/lib/zip-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ARCHIVE_BYTES = 150 * 1024 * 1024; // 150 MB cap to protect memory

/**
 * Admin-only ZIP download for all media in a session:
 * includes the ONE primary audio (assembled or merged chunks) plus images, CVs,
 * and transcript backups — zero heavy archive dependencies (STORE ZIP).
 */
export async function GET(
  _req: Request,
  { params }: { params: { sessionId: string } },
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  if (!isValidSessionUuid(params.sessionId)) {
    return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
  }

  const resolved = await resolveAdminSessionFiles(params.sessionId);
  if (!resolved.keys.length) {
    return NextResponse.json({ error: "No files found for session" }, { status: 404 });
  }

  const entries: ZipEntryInput[] = [];
  let totalBytes = 0;

  const pushEntry = (name: string, data: Buffer) => {
    totalBytes += data.length;
    if (totalBytes > MAX_ARCHIVE_BYTES) {
      throw new Error("ARCHIVE_TOO_LARGE");
    }
    entries.push({ name, data });
  };

  try {
    // 1. Single primary audio
    const assembled = resolved.keys
      .filter((f) => {
        const cls = classifyRecordingFile(f.key);
        return (cls.role === "assembled" || cls.role === "other_audio") && f.size > 0;
      })
      .sort((a, b) => b.size - a.size)[0];

    if (assembled) {
      const data = await readStoredBytes(assembled.key);
      const ext = extFromKey(assembled.key) || "mp4";
      const audioName = buildSessionAudioFilename({
        candidateName: resolved.candidateName,
        sessionId: resolved.sessionId,
        ext,
      });
      pushEntry(`audio/${audioName}`, data);
    } else {
      const selected = selectSessionPartsForPlayback(
        resolved.keys.map((f) => f.key),
        resolved.sessionId,
        "mic",
      );
      if (selected && selected.parts.length > 0) {
        const chunks: Buffer[] = [];
        for (const p of selected.parts) {
          chunks.push(await readStoredBytes(p.key));
        }
        const merged = Buffer.concat(chunks);
        const audioName = buildSessionAudioFilename({
          candidateName: resolved.candidateName,
          sessionId: resolved.sessionId,
          ext: selected.ext,
        });
        pushEntry(`audio/${audioName}`, merged);
      }
    }

    // 2. Images, CVs, transcript backups, other non-chunk files
    for (const f of resolved.keys) {
      const cls = classifyRecordingFile(f.key);
      if (cls.role === "mic_part" || cls.role === "recording_part" || cls.role === "assembled" || cls.role === "other_audio") {
        continue;
      }
      const data = await readStoredBytes(f.key);
      const fileName = f.key.split("/").pop() || "file";
      const folder = f.key.includes("/images/")
        ? "images"
        : f.key.includes("/CV/")
          ? "CV"
          : cls.role === "transcript_backup"
            ? "transcripts"
            : "other";
      pushEntry(`${folder}/${fileName}`, data);
    }
  } catch (err) {
    if (err instanceof Error && err.message === "ARCHIVE_TOO_LARGE") {
      return NextResponse.json(
        { error: "Session archive exceeds 150 MB limit; download files individually." },
        { status: 413 },
      );
    }
    return NextResponse.json({ error: "Failed to package session archive" }, { status: 500 });
  }

  if (!entries.length) {
    return NextResponse.json({ error: "No downloadable files found for session" }, { status: 404 });
  }

  const zip = buildStoreZip(entries);
  const cand = (resolved.candidateName ?? "candidate")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "candidate";
  const zipFilename = sanitizeDownloadFilename(
    `${cand}-${resolved.sessionId.slice(0, 8)}-media.zip`,
    "session-media.zip",
  );

  return new NextResponse(new Uint8Array(zip), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(zip.length),
      "Content-Disposition": `attachment; filename="${zipFilename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
