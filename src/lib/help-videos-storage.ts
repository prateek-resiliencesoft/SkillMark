import { promises as fs } from "node:fs";
import path from "node:path";
import { findHelpVideo } from "@/content/help-videos";
import { localPathForKey, statLocalObject } from "@/lib/storage";

export const HELP_VIDEO_STORAGE_PREFIX = "help-videos";

export type HelpVideoAssetName = "video.mp4" | "poster.webp" | "captions.vtt" | "meta.json";

const ASSET_MIME: Record<HelpVideoAssetName, string> = {
  "video.mp4": "video/mp4",
  "poster.webp": "image/webp",
  "captions.vtt": "text/vtt; charset=utf-8",
  "meta.json": "application/json; charset=utf-8",
};

const VALID_SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function isKnownHelpVideoSlug(slug: string): boolean {
  if (!VALID_SLUG.test(slug)) return false;
  return Boolean(findHelpVideo(slug));
}

export function isAllowedHelpAsset(asset: string): asset is HelpVideoAssetName {
  return asset === "video.mp4" || asset === "poster.webp" || asset === "captions.vtt" || asset === "meta.json";
}

export function helpVideoAssetMime(asset: HelpVideoAssetName): string {
  return ASSET_MIME[asset];
}

export function helpVideoObjectKey(slug: string, asset: HelpVideoAssetName): string {
  if (!isKnownHelpVideoSlug(slug)) {
    throw new Error(`Unknown help video slug: ${slug}`);
  }
  return `${HELP_VIDEO_STORAGE_PREFIX}/${slug}/${asset}`;
}

export async function statHelpVideoAsset(slug: string, asset: HelpVideoAssetName) {
  if (!isKnownHelpVideoSlug(slug)) return null;
  const key = helpVideoObjectKey(slug, asset);
  return statLocalObject(key);
}

export async function writeHelpVideoAsset(
  slug: string,
  asset: HelpVideoAssetName,
  bytes: Buffer,
): Promise<{ key: string; fullPath: string; size: number }> {
  const key = helpVideoObjectKey(slug, asset);
  const fullPath = localPathForKey(key);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, bytes);
  await fs.writeFile(`${fullPath}.meta`, ASSET_MIME[asset], "utf8");
  return { key, fullPath, size: bytes.length };
}

export async function readHelpVideoCaptionsText(slug: string): Promise<string | null> {
  try {
    const info = await statHelpVideoAsset(slug, "captions.vtt");
    if (!info) return null;
    return await fs.readFile(info.fullPath, "utf8");
  } catch {
    return null;
  }
}
