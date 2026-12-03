import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import {
  isInlineMediaMime,
  normalizeMediaMime,
  sanitizeDownloadFilename,
} from "@/lib/admin-media";
import { parseRangeHeader } from "@/lib/http-range";
import { getLegacyS3Object, isLegacyS3Enabled } from "@/lib/legacy-s3";
import { createLogger } from "@/lib/logger";
import { openLocalObjectStream, statLocalObject, verifyFileToken } from "@/lib/storage";

const log = createLogger("api/files");

export const dynamic = "force-dynamic";

function decodeObjectKey(segments: string[]): string | null {
  try {
    return segments.map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/**
 * Serves files from the server disk. Requires a signed ?token= (created by
 * storage.createSignedUrl). Supports HTTP Range so audio/video can seek.
 * The path is the object key itself (orgs/.../recordings/file.webm).
 * Files not on disk yet (recorded before the move off the S3 bucket) are
 * proxied from the legacy bucket, Range included, so old recordings still play.
 */
export async function GET(req: Request, { params }: { params: { bucket: string; path: string[] } }) {
  const objKey = decodeObjectKey(params.path);
  if (!objKey) return NextResponse.json({ error: "Bad path" }, { status: 400 });
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || "";
  if (!(await verifyFileToken(token, params.bucket, objKey))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const download = url.searchParams.get("download") === "1";
  const downloadFilename = url.searchParams.get("filename") || undefined;

  const file = await statLocalObject(objKey);
  if (!file) {
    return (
      (await legacyResponse(objKey, req, "GET", { download, downloadFilename })) ??
      NextResponse.json({ error: "Not found" }, { status: 404 })
    );
  }

  const base: Record<string, string> = {
    ...contentHeaders(file.contentType, objKey, { download, downloadFilename }),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };

  const range = parseRangeHeader(req.headers.get("range"), file.size);
  if (range === "invalid") {
    return new NextResponse(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${file.size}` } });
  }

  if (range) {
    const stream = openLocalObjectStream(file.fullPath, range);
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        ...base,
        "Content-Length": String(range.end - range.start + 1),
        "Content-Range": `bytes ${range.start}-${range.end}/${file.size}`,
      },
    });
  }

  const stream = openLocalObjectStream(file.fullPath);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: { ...base, "Content-Length": String(file.size) },
  });
}

export async function HEAD(req: Request, { params }: { params: { bucket: string; path: string[] } }) {
  const objKey = decodeObjectKey(params.path);
  if (!objKey) return new NextResponse(null, { status: 400 });
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || "";
  if (!(await verifyFileToken(token, params.bucket, objKey))) return new NextResponse(null, { status: 403 });
  const download = url.searchParams.get("download") === "1";
  const downloadFilename = url.searchParams.get("filename") || undefined;

  const file = await statLocalObject(objKey);
  if (!file) {
    return (
      (await legacyResponse(objKey, req, "HEAD", { download, downloadFilename })) ??
      new NextResponse(null, { status: 404 })
    );
  }
  return new NextResponse(null, {
    status: 200,
    headers: {
      ...contentHeaders(file.contentType, objKey, { download, downloadFilename }),
      "Content-Length": String(file.size),
      "Accept-Ranges": "bytes",
    },
  });
}

/**
 * Stored content types come from uploaders, and these files are served on the
 * app origin: normalize MIME from extension when missing/generic and never let
 * active documents (HTML/SVG/XML/JS) render inline.
 */
function contentHeaders(
  storedType: string | null | undefined,
  objKey: string,
  opts?: { download?: boolean; downloadFilename?: string },
): Record<string, string> {
  const mime = normalizeMediaMime(objKey, storedType);
  const inline = !opts?.download && isInlineMediaMime(mime);
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
  if (opts?.download || !inline) {
    const fallback = objKey.split("/").pop() || "download";
    const name = sanitizeDownloadFilename(opts?.downloadFilename || fallback);
    headers["Content-Disposition"] = `attachment; filename="${name}"`;
  }
  return headers;
}

/** Proxy a file from the legacy bucket (null when not configured or not there either). */
async function legacyResponse(
  objKey: string,
  req: Request,
  method: "GET" | "HEAD",
  opts?: { download?: boolean; downloadFilename?: string },
): Promise<NextResponse | null> {
  if (!isLegacyS3Enabled()) return null;
  try {
    const upstream = await getLegacyS3Object(objKey, { method, range: req.headers.get("range") });
    if (!upstream) return null;
    const headers: Record<string, string> = {
      ...contentHeaders(upstream.headers.get("content-type"), objKey, opts),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    };
    for (const h of ["content-length", "content-range"]) {
      const v = upstream.headers.get(h);
      if (v) headers[h === "content-length" ? "Content-Length" : "Content-Range"] = v;
    }
    return new NextResponse(method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch (err) {
    log.error(`Legacy bucket read failed for ${objKey}:`, err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Storage unavailable" }, { status: 502 });
  }
}
