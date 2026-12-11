/**
 * Repeat guard for reconnects (pure, unit-tested).
 *
 * When the live model session drops (rate limit / quota 1011 / 1008, goAway,
 * network) the relay opens a new session and sends a "connection restored"
 * cue that makes the interviewer speak. If the provider keeps dropping the
 * session, every cycle used to make the interviewer read the same question
 * again. This guard allows a spoken resume per question only once (or twice
 * when far apart) until the candidate says something; later ones are sent as
 * silent context only. It also spaces out reconnect storms.
 */

/** Minimum gap before a second spoken resume for the same question. */
export const RESUME_REPEAT_COOLDOWN_MS = 60_000;
/** Spoken resumes per question without any candidate speech in between. */
export const RESUME_MAX_SPOKEN_PER_QUESTION = 2;

export type ResumeDecision = "speak" | "quiet";

export class ResumeGuard {
  private spoken = new Map<number, { count: number; lastAt: number }>();
  touchedAt: number;
  constructor(now = Date.now()) { this.touchedAt = now; }

  decide(questionIndex: number, now = Date.now()): ResumeDecision {
    this.touchedAt = now;
    const e = this.spoken.get(questionIndex);
    if (!e) return "speak";
    if (e.count >= RESUME_MAX_SPOKEN_PER_QUESTION) return "quiet";
    if (now - e.lastAt < RESUME_REPEAT_COOLDOWN_MS) return "quiet";
    return "speak";
  }

  /** Record that a resume / repeat cue made the interviewer speak about this question. */
  noteSpoken(questionIndex: number, now = Date.now()): void {
    this.touchedAt = now;
    const e = this.spoken.get(questionIndex);
    this.spoken.set(questionIndex, { count: (e?.count ?? 0) + 1, lastAt: now });
  }

  /** The candidate said something: the interviewer may be asked to resume again later. */
  noteCandidateSpoke(now = Date.now()): void {
    this.touchedAt = now;
    this.spoken.clear();
  }
}

const GUARD_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Per-interview guards, kept by the relay process so a browser that reconnects
 * (new WebSocket, same sessionId) does not reset the counters.
 */
export function createResumeGuardRegistry() {
  const map = new Map<string, ResumeGuard>();
  return {
    get(sessionId: string, now = Date.now()): ResumeGuard {
      for (const [id, g] of map) if (g !== map.get(sessionId) && now - g.touchedAt > GUARD_TTL_MS) map.delete(id);
      let g = map.get(sessionId);
      if (!g) { g = new ResumeGuard(now); map.set(sessionId, g); }
      return g;
    },
    size: () => map.size,
  };
}

/** Context-only note used instead of a spoken resume once the question was already repeated. */
export function resumeQuietCue(questionNumber: number, total: number, isZh = false): string {
  return isZh
    ? `[SYSTEM] （仅供参考，现在不要说话。）连接已恢复。当前第${questionNumber}题（共${total}题）。你已经把这道题说过了：不要重复、改述或重新朗读，也不要再次道歉。保持安静，等待受访者回答；他们开口后再回应。`
    : `[SYSTEM] (Context only, do not speak now.) Connection restored. We are on question ${questionNumber} of ${total}. You have ALREADY said this question aloud: do NOT repeat, rephrase or re-read it and do NOT apologise again. Stay silent and wait for the participant to answer; respond only after they speak.`;
}

/** Delay before opening another session when the provider keeps dropping us. */
export function reconnectBackoffMs(recentStarts: number[], now = Date.now()): number {
  const n = recentStarts.filter((t) => now - t < 60_000).length;
  if (n < 2) return 0;
  return Math.min(10_000, 2_000 * (n - 1));
}
