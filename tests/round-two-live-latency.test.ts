import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_LIVE_STT_CONCURRENCY,
  LIVE_PART_MAX_ATTEMPTS,
  classifySttFailures,
  decideLivePartOutcome,
  livePartRetryDelayMs,
  liveSttConcurrency,
  parseRetryHintMs,
} from "@/lib/round-two/live-part-retry";
import {
  compareBySpeechTime,
  crossRolePartCopies,
  isAgentParticipant,
  planPartRowInsert,
  type RoledSegment,
} from "@/lib/round-two/transcript-sources";
import { speakerRoleForIdentity } from "@/lib/round-two/types";

const RPM_429 = 'gemini/org#1: Gemini generateContent 429: {"error":{"code":429,"message":"Resource has been exhausted. Please retry in 23.4s."}}';
const DAILY_429 =
  "gemini/org#1: Gemini transcribe 429: Rate limit exceeded for model gemini-3.5-transcribe (limit: 25 requests per day on Free Tier). Please retry in 31m51s";

describe("round 2 agent rooms route is never cached", () => {
  const src = readFileSync("src/app/api/round-two/agent/rooms/route.ts", "utf8");
  it("opts out of the Next data cache (stale [] kept the agent out of every room)", () => {
    assert.match(src, /export const fetchCache = "force-no-store"/);
    assert.match(src, /export const revalidate = 0/);
    assert.match(src, /export const dynamic = "force-dynamic"/);
  });
});

describe("live part STT queue", () => {
  it("runs more than 2 parts at once by default, env-clamped", () => {
    assert.equal(liveSttConcurrency(undefined), DEFAULT_LIVE_STT_CONCURRENCY);
    assert.ok(DEFAULT_LIVE_STT_CONCURRENCY >= 4 && DEFAULT_LIVE_STT_CONCURRENCY <= 6);
    assert.equal(liveSttConcurrency("3"), 3);
    assert.equal(liveSttConcurrency("99"), 8);
    assert.equal(liveSttConcurrency("0"), 1);
    assert.equal(liveSttConcurrency("abc"), DEFAULT_LIVE_STT_CONCURRENCY);
  });

  it("live-part-stt uses the shared queue size, a short STT budget and re-queues", () => {
    const src = readFileSync("src/server/round-two/live-part-stt.ts", "utf8");
    assert.doesNotMatch(src, /const MAX_INFLIGHT = 2;/);
    assert.match(src, /liveSttConcurrency\(process\.env\.ROUND2_LIVE_STT_CONCURRENCY\)/);
    assert.match(src, /LIVE_PART_STT_BUDGET_MS/);
    assert.match(src, /requeueLivePart\(/);
    assert.doesNotMatch(src, /deadlineAt: Date\.now\(\) \+ 45_000/);
  });
});

describe("retry hints", () => {
  it("parses Google / header styles", () => {
    assert.equal(parseRetryHintMs("Please retry in 31m51s"), 1_911_000);
    assert.equal(parseRetryHintMs("Please retry in 23.4s."), 23_400);
    assert.equal(parseRetryHintMs('"retryDelay": "1911s"'), 1_911_000);
    assert.equal(parseRetryHintMs("nothing here"), null);
  });

  it("classifies 429 / auth / other", () => {
    assert.deepEqual(classifySttFailures([RPM_429]), { kind: "rate_limit", retryAfterMs: 23_400 });
    assert.equal(classifySttFailures(["openai/org#1: OpenAI transcribe 401: bad key"]).kind, "auth");
    assert.equal(classifySttFailures(["groq/org#1: socket hang up"]).kind, "other");
    assert.equal(classifySttFailures([]).kind, null);
  });

  it("backs off 5s → 15s → 45s without a hint, uses a short hint, caps at 60s", () => {
    assert.equal(livePartRetryDelayMs(1, null), 5_000);
    assert.equal(livePartRetryDelayMs(2, null), 15_000);
    assert.equal(livePartRetryDelayMs(3, null), 45_000);
    assert.equal(livePartRetryDelayMs(4, null), 60_000);
    assert.equal(livePartRetryDelayMs(1, 23_400), 23_900);
  });
});

describe("429 requeue instead of 'silent/empty'", () => {
  const failed = (failures: string[]) => ({ clips: 0, segments: 2, unTranscribed: 2, failures });

  it("re-queues a rate-limited part (not marked done)", () => {
    const out = decideLivePartOutcome(failed([RPM_429]), 1);
    assert.equal(out.action, "retry");
    if (out.action === "retry") assert.equal(out.delayMs, 23_900);
  });

  it("gives up after max attempts and flags quota", () => {
    const out = decideLivePartOutcome(failed(["gemini/org#1: Gemini transcribe 429: rate limited"]), LIVE_PART_MAX_ATTEMPTS);
    assert.equal(out.action, "give_up");
    if (out.action === "give_up") assert.equal(out.quota, true);
  });

  it("does not hammer a daily quota (long hint) or a bad key", () => {
    const daily = decideLivePartOutcome(failed([DAILY_429]), 1);
    assert.equal(daily.action, "give_up");
    if (daily.action === "give_up") assert.equal(daily.quota, true);
    assert.equal(decideLivePartOutcome(failed(["openai/org#1: OpenAI transcribe 403: forbidden"]), 1).action, "give_up");
  });

  it("silence and empty output stay final; partial success saves", () => {
    assert.equal(decideLivePartOutcome({ clips: 0, segments: 0, unTranscribed: 0, failures: [] }, 1).action, "silent");
    assert.equal(decideLivePartOutcome({ clips: 0, segments: 1, unTranscribed: 0, failures: [] }, 1).action, "empty");
    assert.deepEqual(decideLivePartOutcome({ clips: 1, segments: 2, unTranscribed: 1, failures: [RPM_429] }, 1), {
      action: "save",
      partial: true,
    });
  });
});

describe("speaker from LiveKit identity", () => {
  it("maps identity prefixes to roles", () => {
    assert.equal(speakerRoleForIdentity("cand:abc"), "candidate");
    assert.equal(speakerRoleForIdentity("user:d54c3962"), "interviewer");
    assert.equal(speakerRoleForIdentity("agent:r2"), null);
  });

  it("agent rows are identity rows; part / recording rows are not", () => {
    assert.equal(isAgentParticipant("cand:abc"), true);
    assert.equal(isAgentParticipant("user:abc"), true);
    assert.equal(isAgentParticipant("part:panel:1:3"), false);
    assert.equal(isAgentParticipant("recording:cand"), false);
    assert.equal(isAgentParticipant(null), false);
  });
});

describe("cross-role dedupe (panel mic caught the candidate)", () => {
  const line = "Currently I am working on the Flutter application for a logistics company";
  const row = (id: string, speakerRole: "candidate" | "interviewer", participantId: string, text = line, startMs = 40_954, endMs = 46_714): RoledSegment => ({
    id,
    speakerRole,
    participantId,
    text,
    startMs,
    endMs,
  });

  it("candidate part line replaces the interviewer part copy", () => {
    const plan = planPartRowInsert({ text: line, startMs: 41_000, endMs: 46_700, speakerRole: "candidate" }, [
      row("p1", "interviewer", "part:panel:1:4"),
    ]);
    assert.deepEqual(plan, { action: "insert", deleteIds: ["p1"] });
  });

  it("interviewer part copy of a candidate line is skipped", () => {
    const plan = planPartRowInsert({ text: line, startMs: 41_000, endMs: 46_700, speakerRole: "interviewer" }, [
      row("c1", "candidate", "part:cand:1:4"),
    ]);
    assert.deepEqual(plan, { action: "skip", reason: "cross-role" });
  });

  it("an agent (identity) line wins over any part line", () => {
    const plan = planPartRowInsert({ text: line, startMs: 41_000, endMs: 46_700, speakerRole: "interviewer" }, [
      row("a1", "candidate", "cand:xyz"),
    ]);
    assert.deepEqual(plan, { action: "skip", reason: "agent" });
    assert.deepEqual(crossRolePartCopies({ text: line, startMs: 41_000, endMs: 46_700, speakerRole: "candidate" }, [
      row("p1", "interviewer", "part:panel:1:4"),
      row("a2", "interviewer", "user:abc"),
    ]), ["p1"]);
  });

  it("same-role duplicates are still skipped, different words are kept", () => {
    assert.deepEqual(
      planPartRowInsert({ text: line, startMs: 41_000, endMs: 46_700, speakerRole: "candidate" }, [row("c1", "candidate", "cand:xyz")]),
      { action: "skip", reason: "same-role" },
    );
    assert.deepEqual(
      planPartRowInsert({ text: "Why did you pick Flutter over React Native?", startMs: 41_000, endMs: 46_700, speakerRole: "interviewer" }, [
        row("c1", "candidate", "part:cand:1:4"),
      ]),
      { action: "insert", deleteIds: [] },
    );
  });

  it("a later echo-back question is not treated as bleed", () => {
    const plan = planPartRowInsert({ text: line, startMs: 60_000, endMs: 64_000, speakerRole: "interviewer" }, [
      row("c1", "candidate", "part:cand:1:4"),
    ]);
    assert.equal(plan.action, "insert");
  });
});

describe("speech-time order", () => {
  it("sorts by start, then end, then id", () => {
    const rows = [
      { id: "b", startMs: 50_954, endMs: 56_714 },
      { id: "a", startMs: 40_954, endMs: 46_714 },
      { id: "c", startMs: 50_954, endMs: 52_000 },
    ];
    assert.deepEqual(rows.sort(compareBySpeechTime).map((r) => r.id), ["a", "c", "b"]);
  });
});
