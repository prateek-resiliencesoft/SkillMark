import { NextResponse } from "next/server";
import { requireAdminApiAuth } from "@/lib/admin-auth";
import { streamStoredObjectResponse } from "@/lib/admin-media-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Admin-only file stream/download endpoint authenticated by session cookie.
 * Supports Range/206, normalized Content-Type, path-traversal guard, and
 * `?download=1&filename=...` for single-file downloads.
 */
export async function GET(req: Request) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const objKey = (url.searchParams.get("key") || "").trim();
  if (!objKey) {
    return NextResponse.json({ error: "Missing key parameter" }, { status: 400 });
  }

  return streamStoredObjectResponse({
    objKey,
    rangeHeader: req.headers.get("range"),
    method: "GET",
    download: url.searchParams.get("download") === "1",
    downloadFilename: url.searchParams.get("filename") || undefined,
  });
}

export async function HEAD(req: Request) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const objKey = (url.searchParams.get("key") || "").trim();
  if (!objKey) {
    return new NextResponse(null, { status: 400 });
  }

  return streamStoredObjectResponse({
    objKey,
    rangeHeader: req.headers.get("range"),
    method: "HEAD",
    download: url.searchParams.get("download") === "1",
    downloadFilename: url.searchParams.get("filename") || undefined,
  });
}
