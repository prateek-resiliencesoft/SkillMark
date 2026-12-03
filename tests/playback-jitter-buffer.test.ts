import assert from "node:assert/strict";
import test from "node:test";

import {
  JITTER_BUFFER_ADAPTIVE_MAX_MS,
  JITTER_BUFFER_DECAY_CLEAN_REPLIES,
  JITTER_BUFFER_DECAY_STEP_MS,
  JITTER_BUFFER_LOW_WATER_MS,
  JITTER_BUFFER_MAX_WAIT_MS,
  JITTER_BUFFER_TARGET_MS,
  JITTER_BUFFER_UNDERRUN_STEP_MS,
  PLAYBACK_SAMPLE_RATE,
  decayJitterTargetMs,
  nextJitterTargetMs,
  samplesToDurationMs,
  shouldFlushPlaybackQueue,
} from "@/lib/voice/playback-jitter-buffer";

test("samplesToDurationMs converts PCM sample counts to milliseconds", () => {
  assert.equal(samplesToDurationMs(24_000, PLAYBACK_SAMPLE_RATE), 1000);
  assert.equal(samplesToDurationMs(0, PLAYBACK_SAMPLE_RATE), 0);
});

test("jitter buffer constants use raised adaptive pre-roll bounds", () => {
  assert.equal(JITTER_BUFFER_TARGET_MS, 320);
  assert.equal(JITTER_BUFFER_LOW_WATER_MS, 120);
  assert.equal(JITTER_BUFFER_MAX_WAIT_MS, 400);
  assert.equal(JITTER_BUFFER_UNDERRUN_STEP_MS, 80);
  assert.equal(JITTER_BUFFER_ADAPTIVE_MAX_MS, 1200);
});

test("playback queue flushes when low-water playback has enough buffered audio", () => {
  const queuedSamples = Math.ceil((PLAYBACK_SAMPLE_RATE * JITTER_BUFFER_TARGET_MS) / 1000);
  assert.equal(
    shouldFlushPlaybackQueue({
      queuedSamples,
      bufferedAheadMs: 10,
      firstChunkQueuedAtMs: 1000,
      nowMs: 1050,
    }),
    true,
  );
});

test("playback queue appends immediately while audio is already playing (no gaps)", () => {
  const queuedSamples = Math.ceil((PLAYBACK_SAMPLE_RATE * 80) / 1000);
  assert.equal(
    shouldFlushPlaybackQueue({
      queuedSamples,
      bufferedAheadMs: 220,
      firstChunkQueuedAtMs: 1000,
      nowMs: 1080,
    }),
    true,
  );
});

test("cold start waits for initial pre-roll cushion before playing", () => {
  const queuedSamples = Math.ceil((PLAYBACK_SAMPLE_RATE * 160) / 1000);
  assert.equal(
    shouldFlushPlaybackQueue({
      queuedSamples,
      bufferedAheadMs: 0,
      firstChunkQueuedAtMs: 1000,
      nowMs: 1160,
    }),
    false,
  );
});

test("playback queue max wait scales with adaptive target", () => {
  const queuedSamples = Math.ceil((PLAYBACK_SAMPLE_RATE * 80) / 1000);
  // Adaptive target 700ms -> max wait = max(400, 750) = 750ms
  assert.equal(
    shouldFlushPlaybackQueue({
      queuedSamples,
      bufferedAheadMs: 0,
      firstChunkQueuedAtMs: 1000,
      nowMs: 1600,
      targetMs: 700,
    }),
    false,
  );
  assert.equal(
    shouldFlushPlaybackQueue({
      queuedSamples,
      bufferedAheadMs: 0,
      firstChunkQueuedAtMs: 1000,
      nowMs: 1750,
      targetMs: 700,
    }),
    true,
  );
});

test("nextJitterTargetMs steps by 80ms and caps at 1200ms", () => {
  assert.equal(nextJitterTargetMs(JITTER_BUFFER_TARGET_MS), 400);
  assert.equal(nextJitterTargetMs(1160), JITTER_BUFFER_ADAPTIVE_MAX_MS);
  assert.equal(nextJitterTargetMs(1200), JITTER_BUFFER_ADAPTIVE_MAX_MS);
});

test("decayJitterTargetMs decays slowly after N clean replies and floors at initial target", () => {
  let target = 400;
  let clean = 0;
  for (let i = 1; i < JITTER_BUFFER_DECAY_CLEAN_REPLIES; i++) {
    const r = decayJitterTargetMs(target, clean);
    assert.equal(r.targetMs, 400);
    assert.equal(r.cleanReplies, i);
    target = r.targetMs;
    clean = r.cleanReplies;
  }
  const decayed = decayJitterTargetMs(target, clean);
  assert.equal(decayed.targetMs, 400 - JITTER_BUFFER_DECAY_STEP_MS);
  assert.equal(decayed.cleanReplies, 0);

  // Floor at initial target
  const floored = decayJitterTargetMs(JITTER_BUFFER_TARGET_MS, 2);
  assert.equal(floored.targetMs, JITTER_BUFFER_TARGET_MS);
  assert.equal(floored.cleanReplies, 0);
});
