/** Plain-English why live Round 2 transcript is empty (pure; used by panel live query). */
export function formatLiveTranscriptEmptyHint(input: {
  secretOk: boolean;
  providers: string[];
  /** ms since last agent rooms poll; null = never. */
  agentAgeMs: number | null;
}): string {
  if (!input.secretOk) {
    return "Live text blocked: ROUND2_AGENT_SECRET missing on the app (16+ chars). Set it in .env / .env.dev, restart app + round2-agent.";
  }
  if (!input.providers.length) {
    return "Live text blocked: no speech-to-text keys. Add Gemini / OpenAI / Groq in Settings → AI → Round 2 transcript (or ROUND2_STT_* / provider env keys), then restart round2-agent.";
  }
  const providers = input.providers.join(" → ");
  const age = input.agentAgeMs;
  if (age == null || age > 30_000) {
    const seen = age == null ? "never" : Math.round(age / 1000) + "s ago";
    return (
      "Live text blocked: round2-agent not polling (last seen " +
      seen +
      "). Start video profile: docker compose --profile video up -d round2-agent. Check logs for poll / joined / segment saved. STT ready: " +
      providers +
      "."
    );
  }
  return (
    "No lines yet (agent polling, STT " +
    providers +
    "). Speak for a few seconds — if still empty, agent logs: audio peakRms / transcribing / STT errors."
  );
}
