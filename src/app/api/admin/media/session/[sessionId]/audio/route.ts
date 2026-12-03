import { requireAdminApiAuth } from "@/lib/admin-auth";
import { streamAdminSessionAudio } from "@/lib/admin-media-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseSource(raw: string | null): "auto" | "assembled" | "mic" {
  if (raw === "assembled" || raw === "mic") return raw;
  return "auto";
}

/**
 * Admin-only single playable audio endpoint for an interview session.
 * Prefers a complete assembled recording (`recording-*`) when present and
 * non-empty; otherwise streams concatenated `micpart-*` (or `part-*`) chunks
 * with Range/206 support (and optional ffmpeg remux for accurate duration).
 */
export async function GET(
  req: Request,
  { params }: { params: { sessionId: string } },
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  return streamAdminSessionAudio({
    sessionId: params.sessionId,
    source: parseSource(url.searchParams.get("source")),
    rangeHeader: req.headers.get("range"),
    method: "GET",
    download: url.searchParams.get("download") === "1",
    requestedFilename: url.searchParams.get("filename"),
  });
}

export async function HEAD(
  req: Request,
  { params }: { params: { sessionId: string } },
) {
  const auth = await requireAdminApiAuth();
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  return streamAdminSessionAudio({
    sessionId: params.sessionId,
    source: parseSource(url.searchParams.get("source")),
    rangeHeader: req.headers.get("range"),
    method: "HEAD",
    download: url.searchParams.get("download") === "1",
    requestedFilename: url.searchParams.get("filename"),
  });
}
