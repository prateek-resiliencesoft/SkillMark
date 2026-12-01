import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatLiveTranscriptEmptyHint } from "@/lib/round-two/transcript-empty-hint";

describe("formatLiveTranscriptEmptyHint", () => {
  it("flags missing agent secret first", () => {
    assert.match(formatLiveTranscriptEmptyHint({ secretOk: false, providers: ["gemini"], agentAgeMs: 0 }), /ROUND2_AGENT_SECRET/);
  });

  it("flags missing STT next", () => {
    assert.match(formatLiveTranscriptEmptyHint({ secretOk: true, providers: [], agentAgeMs: 0 }), /speech-to-text/);
  });

  it("flags agent not polling", () => {
    assert.match(
      formatLiveTranscriptEmptyHint({ secretOk: true, providers: ["gemini", "openai"], agentAgeMs: null }),
      /not polling/,
    );
  });

  it("waits for speech when agent + STT ok", () => {
    assert.match(formatLiveTranscriptEmptyHint({ secretOk: true, providers: ["groq"], agentAgeMs: 1000 }), /No lines yet/);
  });
});
