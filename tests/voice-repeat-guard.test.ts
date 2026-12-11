import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  ResumeGuard,
  createResumeGuardRegistry,
  reconnectBackoffMs,
  resumeQuietCue,
  RESUME_REPEAT_COOLDOWN_MS,
} from "../src/lib/voice/resume-guard";

describe("ResumeGuard (reconnect repeat prevention)", () => {
  it("speaks the first resume for a question", () => {
    assert.equal(new ResumeGuard().decide(2, 1000), "speak");
  });

  it("keeps a second resume within the cooldown silent (rate-limit flapping)", () => {
    const g = new ResumeGuard();
    g.noteSpoken(2, 1000);
    assert.equal(g.decide(2, 1000 + 5_000), "quiet");
    assert.equal(g.decide(2, 1000 + RESUME_REPEAT_COOLDOWN_MS - 1), "quiet");
  });

  it("allows one more spoken resume after the cooldown, then never until the candidate speaks", () => {
    const g = new ResumeGuard();
    g.noteSpoken(2, 0);
    assert.equal(g.decide(2, RESUME_REPEAT_COOLDOWN_MS + 1), "speak");
    g.noteSpoken(2, RESUME_REPEAT_COOLDOWN_MS + 1);
    assert.equal(g.decide(2, 10 * RESUME_REPEAT_COOLDOWN_MS), "quiet");
  });

  it("is per question and resets when the candidate speaks", () => {
    const g = new ResumeGuard();
    g.noteSpoken(2, 0);
    assert.equal(g.decide(3, 1), "speak");
    g.noteCandidateSpoke(2);
    assert.equal(g.decide(2, 3), "speak");
  });

  it("registry keeps one guard per session and drops stale ones", () => {
    const r = createResumeGuardRegistry();
    const a = r.get("s1", 0);
    assert.equal(r.get("s1", 10), a);
    assert.notEqual(r.get("s2", 20), a);
    r.get("s3", 3 * 60 * 60 * 1000);
    assert.equal(r.size(), 1);
  });

  it("quiet cue forbids repeating and speaking", () => {
    const en = resumeQuietCue(3, 8);
    assert.match(en, /do not speak now/i);
    assert.match(en, /do NOT repeat/);
    assert.match(resumeQuietCue(3, 8, true), /不要重复/);
  });
});

describe("reconnectBackoffMs", () => {
  it("does not delay the first two reconnects", () => {
    assert.equal(reconnectBackoffMs([], 1000), 0);
    assert.equal(reconnectBackoffMs([900], 1000), 0);
  });
  it("grows with recent reconnects and is capped", () => {
    assert.equal(reconnectBackoffMs([100, 200], 1000), 2000);
    assert.equal(reconnectBackoffMs([100, 200, 300], 1000), 4000);
    assert.equal(reconnectBackoffMs(Array(9).fill(500), 1000), 10_000);
  });
  it("ignores reconnects older than a minute", () => {
    assert.equal(reconnectBackoffMs([0, 1, 2], 120_000), 0);
  });
});

describe("relay wiring (source checks)", () => {
  const gem = fs.readFileSync(new URL("../server/gemini-voice-relay.ts", import.meta.url), "utf8");
  const oai = fs.readFileSync(new URL("../server/openai-voice-relay.ts", import.meta.url), "utf8");

  it("gemini: ignores messages from a replaced (stale) socket", () => {
    assert.match(gem, /ws\.on\("message", \(d: Buffer\) => \{ if \(ws === gem\) onGeminiMessage\(d\); \}\);/);
  });
  it("gemini: every spoken resume goes through the guard", () => {
    assert.match(gem, /function speakResume\(/);
    assert.equal((gem.match(/sayText\(resumeCue\(/g) ?? []).length, 1, "only speakResume may speak the resume cue");
    assert.match(gem, /resumeGuard\.decide\(currentQuestionIndex\) === "quiet"/);
    assert.match(gem, /reconnectBackoffMs\(reconnectStarts\)/);
  });
  it("openai: a question-prompt retry does not inject the prompt again", () => {
    assert.match(oai, /function sendQuestionPrompt\(prompt: string, retriesLeft = 2, isRetry = false\)/);
    assert.match(oai, /sendQuestionPrompt\(prompt, retriesLeft - 1, true\)/);
  });
});
