import assert from "node:assert/strict";
import test from "node:test";
import { UnderrunStatsTracker } from "../src/lib/voice/underrun-stats";

test("UnderrunStatsTracker accumulates count, total/max gap, and distinct replies", () => {
  const tracker = new UnderrunStatsTracker({ minIntervalMs: 30_000, maxReports: 10 });

  const first = tracker.recordUnderrun({ gapMs: 240.4, jitterTargetMs: 400, nowMs: 1_000 });
  assert.ok(first);
  assert.equal(first.count, 1);
  assert.equal(first.totalGapMs, 240);
  assert.equal(first.maxGapMs, 240);
  assert.equal(first.replies, 1);
  assert.equal(first.jitterTargetMs, 400);

  // Second underrun in same reply within 30s -> rate-limited (null), replies stays 1
  const second = tracker.recordUnderrun({ gapMs: 820, jitterTargetMs: 480, nowMs: 5_000 });
  assert.equal(second, null);

  tracker.endReply();

  // Third underrun in next reply after 30s -> emits report with replies=2
  const third = tracker.recordUnderrun({ gapMs: 150, jitterTargetMs: 560, nowMs: 32_000 });
  assert.ok(third);
  assert.equal(third.count, 3);
  assert.equal(third.totalGapMs, 240 + 820 + 150);
  assert.equal(third.maxGapMs, 820);
  assert.equal(third.replies, 2);
  assert.equal(third.jitterTargetMs, 560);
});

test("UnderrunStatsTracker enforces max report cap", () => {
  const tracker = new UnderrunStatsTracker({ minIntervalMs: 100, maxReports: 2 });
  assert.ok(tracker.recordUnderrun({ gapMs: 100, jitterTargetMs: 400, nowMs: 0 }));
  assert.ok(tracker.recordUnderrun({ gapMs: 100, jitterTargetMs: 480, nowMs: 200 }));
  assert.equal(tracker.recordUnderrun({ gapMs: 100, jitterTargetMs: 560, nowMs: 400 }), null);
  assert.equal(tracker.flushSummary(), null);
});

test("UnderrunStatsTracker flushSummary reports only when unreported underruns exist", () => {
  const tracker = new UnderrunStatsTracker({ minIntervalMs: 30_000, maxReports: 10 });
  assert.equal(tracker.flushSummary(), null);

  assert.ok(tracker.recordUnderrun({ gapMs: 300, jitterTargetMs: 400, nowMs: 1_000 }));
  // Already reported at count=1
  assert.equal(tracker.flushSummary(), null);

  // One more rate-limited underrun -> flushSummary should emit final report
  assert.equal(tracker.recordUnderrun({ gapMs: 500, jitterTargetMs: 480, nowMs: 2_000 }), null);
  const summary = tracker.flushSummary();
  assert.ok(summary);
  assert.equal(summary.count, 2);
  assert.equal(summary.totalGapMs, 800);
  assert.equal(summary.maxGapMs, 500);
  assert.equal(summary.final, true);
  // Second flushSummary is a no-op
  assert.equal(tracker.flushSummary(), null);
});
