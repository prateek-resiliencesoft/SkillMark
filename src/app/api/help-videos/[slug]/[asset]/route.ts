import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import {
  helpVideoAssetMime,
  isKnownHelpVideoSlug,
  statHelpVideoAsset,
  type HelpVideoAssetName,
} from "@/lib/help-videos-storage";
import { openLocalObjectStream } from "@/lib/storage";

export const dynamic = "force-dynamic";

const PUBLIC_ASSETS = new Set<HelpVideoAssetName>(["poster.webp", "captions.vtt", "meta.json"]);

function resolvePublicAsset(raw: string): HelpVideoAssetName | null {
  const asset = decodeURIComponent(raw || "").trim() as HelpVideoAssetName;
  return PUBLIC_ASSETS.has(asset) ? asset : null;
}

export async function GET(
  _req: Request,
  { params }: { params: { slug: string; asset: string } },
) {
  const slug = decodeURIComponent(params.slug || "").trim();
  const asset = resolvePublicAsset(params.asset);
  if (!asset || !isKnownHelpVideoSlug(slug)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const file = await statHelpVideoAsset(slug, asset);
  if (!file) {
    return NextResponse.json({ error: "Asset not uploaded yet" }, { status: 404 });
  }

  const stream = openLocalObjectStream(file.fullPath);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": helpVideoAssetMime(asset),
      "Content-Length": String(file.size),
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function HEAD(
  _req: Request,
  { params }: { params: { slug: string; asset: string } },
) {
  const slug = decodeURIComponent(params.slug || "").trim();
  const asset = resolvePublicAsset(params.asset);
  if (!asset || !isKnownHelpVideoSlug(slug)) {
    return new NextResponse(null, { status: 404 });
  }

  const file = await statHelpVideoAsset(slug, asset);
  if (!file) {
    return new NextResponse(null, { status: 404 });
  }

  return new NextResponse(null, {
    status: 200,
    headers: {
      "Content-Type": helpVideoAssetMime(asset),
      "Content-Length": String(file.size),
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
