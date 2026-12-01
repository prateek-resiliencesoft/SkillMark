import { NextResponse } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { isAgentRequest } from "@/server/round-two/agent-auth";
import { noteAgentAudio } from "@/server/round-two/agent-seen";

export const dynamic = "force-dynamic";

const log = createLogger("api/round-two/agent/diag");

const Body = z.object({
  roundTwoId: z.string().uuid(),
  peaks: z
    .array(
      z.object({
        identity: z.string().min(1).max(200),
        peakRms: z.number(),
        frames: z.number(),
        utterances: z.number(),
        tip: z.string().max(300).optional(),
      }),
    )
    .max(20),
  lastError: z.string().max(500).nullable().optional(),
});

/** Agent posts periodic audio levels so the panel debug strip can show hearing/STT health. */
export async function POST(req: Request) {
  if (!isAgentRequest(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    log.warn("bad diag", parsed.error.flatten());
    return NextResponse.json({ error: "Invalid" }, { status: 400 });
  }
  noteAgentAudio(parsed.data.roundTwoId, parsed.data.peaks, parsed.data.lastError ?? null);
  return NextResponse.json({ ok: true });
}
