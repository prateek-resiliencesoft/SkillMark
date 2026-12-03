export interface UnderrunReportPayload {
  count: number;
  totalGapMs: number;
  maxGapMs: number;
  jitterTargetMs: number;
  replies: number;
  final?: boolean;
}

export interface UnderrunStatsOptions {
  minIntervalMs?: number;
  maxReports?: number;
}

/**
 * Accumulates per-session audio underrun telemetry and rate-limits outgoing
 * reports (at most once per `minIntervalMs`, capped at `maxReports` per
 * session, plus an optional final summary on unmount/end when unreported
 * underruns remain).
 */
export class UnderrunStatsTracker {
  private readonly minIntervalMs: number;
  private readonly maxReports: number;
  private count = 0;
  private totalGapMs = 0;
  private maxGapMs = 0;
  private replies = 0;
  private jitterTargetMs = 0;
  private currentReplyAffected = false;
  private reportsSent = 0;
  private lastReportAtMs: number | null = null;
  private reportedCount = 0;

  constructor(opts: UnderrunStatsOptions = {}) {
    this.minIntervalMs = opts.minIntervalMs ?? 30_000;
    this.maxReports = opts.maxReports ?? 10;
  }

  recordUnderrun(input: {
    gapMs: number;
    jitterTargetMs: number;
    nowMs: number;
  }): UnderrunReportPayload | null {
    const gap = Math.max(0, Math.round(Number.isFinite(input.gapMs) ? input.gapMs : 0));
    this.count += 1;
    this.totalGapMs += gap;
    if (gap > this.maxGapMs) this.maxGapMs = gap;
    this.jitterTargetMs = Math.round(input.jitterTargetMs);
    if (!this.currentReplyAffected) {
      this.currentReplyAffected = true;
      this.replies += 1;
    }

    if (this.reportsSent >= this.maxReports) return null;
    if (this.lastReportAtMs !== null && input.nowMs - this.lastReportAtMs < this.minIntervalMs) {
      return null;
    }

    this.lastReportAtMs = input.nowMs;
    this.reportsSent += 1;
    this.reportedCount = this.count;
    return this.snapshot();
  }

  endReply(): void {
    this.currentReplyAffected = false;
  }

  flushSummary(): UnderrunReportPayload | null {
    if (this.count <= 0 || this.count <= this.reportedCount) return null;
    if (this.reportsSent >= this.maxReports) return null;
    this.reportsSent += 1;
    this.reportedCount = this.count;
    return { ...this.snapshot(), final: true };
  }

  snapshot(): UnderrunReportPayload {
    return {
      count: this.count,
      totalGapMs: this.totalGapMs,
      maxGapMs: this.maxGapMs,
      jitterTargetMs: this.jitterTargetMs,
      replies: this.replies,
    };
  }

  reset(): void {
    this.count = 0;
    this.totalGapMs = 0;
    this.maxGapMs = 0;
    this.replies = 0;
    this.jitterTargetMs = 0;
    this.currentReplyAffected = false;
    this.reportsSent = 0;
    this.lastReportAtMs = null;
    this.reportedCount = 0;
  }
}
