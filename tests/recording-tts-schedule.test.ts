import assert from "node:assert/strict";
import test from "node:test";
import {
  RECORDING_TTS_FADE_IN_SAMPLES,
  RECORDING_TTS_PREROLL_S,
  applyTtsFadeIn,
  nextTtsStart,
} from "../src/lib/recording-tts-schedule";

test("nextTtsStart appends contiguously when queue has audio ahead", () => {
  const res = nextTtsStart({ now: 1.0, lastEnd: 1.5 });
  assert.equal(res.startAt, 1.5);
  assert.equal(res.afterGap, false);
});

test("nextTtsStart adds preroll and flags fade-in after a gap or on cold start", () => {
  const cold = nextTtsStart({ now: 2.0, lastEnd: 0 });
  assert.equal(cold.startAt, 2.0 + RECORDING_TTS_PREROLL_S);
  assert.equal(cold.afterGap, true);

  const dry = nextTtsStart({ now: 5.0, lastEnd: 4.8, preRollS: 0.2 });
  assert.equal(dry.startAt, 5.2);
  assert.equal(dry.afterGap, true);

  const exact = nextTtsStart({ now: 5.0, lastEnd: 5.0, preRollS: 0.2 });
  assert.equal(exact.startAt, 5.2);
  assert.equal(exact.afterGap, true);
});

test("nextTtsStart restarts cleanly after reset (lastEnd = 0)", () => {
  const afterReset = nextTtsStart({ now: 10.0, lastEnd: 0, preRollS: 0.18 });
  assert.equal(afterReset.startAt, 10.18);
  assert.equal(afterReset.afterGap, true);
});

test("applyTtsFadeIn ramps the leading samples without mutating input", () => {
  const input = new Float32Array(200).fill(1.0);
  const faded = applyTtsFadeIn(input, RECORDING_TTS_FADE_IN_SAMPLES);
  assert.notEqual(faded, input);
  assert.equal(input[0], 1.0);
  assert.equal(faded[0], 0);
  assert.ok(faded[Math.floor(RECORDING_TTS_FADE_IN_SAMPLES / 2)] > 0.4);
  assert.ok(faded[Math.floor(RECORDING_TTS_FADE_IN_SAMPLES / 2)] < 0.6);
  assert.equal(faded[RECORDING_TTS_FADE_IN_SAMPLES], 1.0);
});
