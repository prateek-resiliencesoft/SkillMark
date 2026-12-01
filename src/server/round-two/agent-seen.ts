import "server-only";
import { formatLiveTranscriptEmptyHint } from "@/lib/round-two/transcript-empty-hint";
import { resolveRoundTwoStt } from "@/server/round-two/stt";

/** Last successful `/api/round-two/agent/rooms` poll (same Node process as the app). */
let lastAgentPollAt: number | null = null;

export type AgentAudioPeak = {
  identity: string;
  peakRms: number;
  frames: number;
  utterances: number;
  tip?: string;
};

export type AgentRoomDiag = {
  at: number;
  peaks: AgentAudioPeak[];
  lastError?: string | null;
};

const roomDiag = new Map<string, AgentRoomDiag>();

export function markAgentPoll(): void {
  lastAgentPollAt = Date.now();
}

/** ms since last agent rooms poll, or null if never. */
export function agentPollAgeMs(): number | null {
  return lastAgentPollAt == null ? null : Date.now() - lastAgentPollAt;
}

export function noteAgentAudio(roundTwoId: string, peaks: AgentAudioPeak[], lastError?: string | null): void {
  roomDiag.set(roundTwoId, { at: Date.now(), peaks, lastError: lastError ?? null });
}

export function getAgentRoomDiag(roundTwoId: string): AgentRoomDiag | null {
  return roomDiag.get(roundTwoId) ?? null;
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

/** Structured debug blob for the live room UI. */
export async function liveTranscriptDebug(organizationId: string, roundTwoId: string) {
  const secret = process.env.ROUND2_AGENT_SECRET?.trim() ?? "";
  const stt = await resolveRoundTwoStt(organizationId).catch(() => []);
  const diag = getAgentRoomDiag(roundTwoId);
  return {
    secretOk: secret.length >= 16,
    agentAgeMs: agentPollAgeMs(),
    sttProviders: stt.map((t) => `${t.provider}/${t.model}`),
    agentAudio: diag,
  };
}
