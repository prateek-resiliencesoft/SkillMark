import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { parseRangeHeader } from "@/lib/http-range";
import {
  helpVideoAssetMime,
  isKnownHelpVideoSlug,
  statHelpVideoAsset,
} from "@/lib/help-videos-storage";
import { openLocalObjectStream } from "@/lib/storage";

export const dynamic = "force-dynamic";

function baseHeaders(): Record<string, string> {
  return {
    "Content-Type": helpVideoAssetMime("video.mp4"),
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    "X-Content-Type-Options": "nosniff",
  };
}

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  const slug = decodeURIComponent(params.slug || "").trim();
  if (!isKnownHelpVideoSlug(slug)) {
    return NextResponse.json({ error: "Help video not found" }, { status: 404 });
  }

  const file = await statHelpVideoAsset(slug, "video.mp4");
  if (!file) {
    return NextResponse.json({ error: "Help video recording not uploaded yet" }, { status: 404 });
  }

  const headers = baseHeaders();
  const range = parseRangeHeader(req.headers.get("range"), file.size);
  if (range === "invalid") {
    return new NextResponse(null, {
      status: 416,
      headers: { ...headers, "Content-Range": `bytes */${file.size}` },
    });
  }

  if (range) {
    const stream = openLocalObjectStream(file.fullPath, range);
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        ...headers,
        "Content-Length": String(range.end - range.start + 1),
        "Content-Range": `bytes ${range.start}-${range.end}/${file.size}`,
      },
    });
  }

  const stream = openLocalObjectStream(file.fullPath);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      ...headers,
      "Content-Length": String(file.size),
    },
  });
}

export async function HEAD(_req: Request, { params }: { params: { slug: string } }) {
  const slug = decodeURIComponent(params.slug || "").trim();
  if (!isKnownHelpVideoSlug(slug)) {
    return new NextResponse(null, { status: 404 });
  }

  const file = await statHelpVideoAsset(slug, "video.mp4");
  if (!file) {
    return new NextResponse(null, { status: 404 });
  }

  return new NextResponse(null, {
    status: 200,
    headers: {
      ...baseHeaders(),
      "Content-Length": String(file.size),
    },
  });
}
