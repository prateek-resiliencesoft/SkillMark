import "server-only";
import { formatLiveTranscriptEmptyHint } from "@/lib/round-two/transcript-empty-hint";
import { resolveRoundTwoStt } from "@/server/round-two/stt";

/** Last successful `/api/round-two/agent/rooms` poll (same Node process as the app). */
let lastAgentPollAt: number | null = null;

export function markAgentPoll(): void {
  lastAgentPollAt = Date.now();
}

/** ms since last agent rooms poll, or null if never. */
export function agentPollAgeMs(): number | null {
  return lastAgentPollAt == null ? null : Date.now() - lastAgentPollAt;
}

/** Panel live query: diagnose empty transcript. */
export async function liveTranscriptEmptyHint(organizationId: string): Promise<string> {
  const secret = process.env.ROUND2_AGENT_SECRET?.trim() ?? "";
  const stt = await resolveRoundTwoStt(organizationId).catch(() => []);
  return formatLiveTranscriptEmptyHint({
    secretOk: secret.length >= 16,
    providers: stt.map((t) => t.provider),
    agentAgeMs: agentPollAgeMs(),
  });
}
