import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdminApiAuth } from "@/lib/admin-auth";
import {
  isKnownHelpVideoSlug,
  writeHelpVideoAsset,
  type HelpVideoAssetName,
} from "@/lib/help-videos-storage";

export const dynamic = "force-dynamic";

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_SIDE_ASSET_BYTES = 10 * 1024 * 1024;

function hasValidUploadSecret(req: Request): boolean {
  const secret = process.env.HELP_VIDEOS_UPLOAD_SECRET?.trim();
  if (!secret) return false;
  const auth = req.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (!match) return false;
  const provided = Buffer.from(match[1].trim(), "utf8");
  const expected = Buffer.from(secret, "utf8");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

const FIELD_TO_ASSET: Array<{ field: string; asset: HelpVideoAssetName; maxBytes: number }> = [
  { field: "video", asset: "video.mp4", maxBytes: MAX_VIDEO_BYTES },
  { field: "poster", asset: "poster.webp", maxBytes: MAX_SIDE_ASSET_BYTES },
  { field: "captions", asset: "captions.vtt", maxBytes: MAX_SIDE_ASSET_BYTES },
  { field: "meta", asset: "meta.json", maxBytes: MAX_SIDE_ASSET_BYTES },
];

export async function POST(req: Request) {
  if (!hasValidUploadSecret(req)) {
    const auth = await requireAdminApiAuth();
    if (!auth.ok) return auth.response;
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data payload" }, { status: 400 });
  }

  const slug = String(form.get("slug") ?? "").trim();
  if (!isKnownHelpVideoSlug(slug)) {
    return NextResponse.json({ error: `Unknown help video slug: ${slug || "(empty)"}` }, { status: 400 });
  }

  const uploaded: Array<{ asset: HelpVideoAssetName; size: number }> = [];

  for (const { field, asset, maxBytes } of FIELD_TO_ASSET) {
    const entry = form.get(field);
    if (!entry) continue;
    if (typeof entry === "string") {
      const bytes = Buffer.from(entry, "utf8");
      if (bytes.length > maxBytes) {
        return NextResponse.json({ error: `${asset} exceeds size limit` }, { status: 413 });
      }
      const res = await writeHelpVideoAsset(slug, asset, bytes);
      uploaded.push({ asset, size: res.size });
      continue;
    }

    if (entry.size > maxBytes) {
      return NextResponse.json({ error: `${asset} exceeds size limit` }, { status: 413 });
    }
    const bytes = Buffer.from(await entry.arrayBuffer());
    const res = await writeHelpVideoAsset(slug, asset, bytes);
    uploaded.push({ asset, size: res.size });
  }

  if (uploaded.length === 0) {
    return NextResponse.json(
      { error: "No valid asset fields provided (expected video, poster, captions, or meta)" },
      { status: 400 },
    );
  }

  return NextResponse.json({ ok: true, slug, uploaded });
}
