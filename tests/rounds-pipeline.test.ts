import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summarizePipeline, type PipelineRoundInput } from "@/lib/rounds/pipeline";

const r1: PipelineRoundInput = { roundNumber: 1, kind: "ai", status: "completed", decision: "approved" };
const r = (p: Partial<PipelineRoundInput> & { roundNumber: number }): PipelineRoundInput => ({
  kind: "manual",
  status: "scheduled",
  decision: "none",
  ...p,
});

describe("summarizePipeline", () => {
  it("round 1 approved only: ready for round 2", () => {
    const s = summarizePipeline([r1]);
    assert.equal(s.state, "ready");
    assert.equal(s.group, "needs_action");
    assert.equal(s.nextRoundNumber, 2);
  });

  it("scheduled or invited rounds are in progress", () => {
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2 })]).group, "in_progress");
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, kind: "ai", status: "invited" })]).label, "Round 2 invited");
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, kind: "ai", status: "expired" })]).label, "Round 2 link expired");
  });

  it("a live manual round needs action, a live AI round does not", () => {
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, status: "in_progress" })]).state, "live");
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, kind: "ai", status: "in_progress" })]).state, "in_progress");
  });

  it("a finished round without a decision needs a decision, unless its report is not ready", () => {
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, status: "ended", reportStatus: "ready" })]).state, "decide");
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, kind: "ai", status: "completed" })]).state, "decide");
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, status: "ended", reportStatus: "generating" })]).state, "report");
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, status: "ended", reportStatus: "failed" })]).label, "Round 2 report failed");
  });

  it("approved rounds chain on to any round number", () => {
    const rounds = [r1, r({ roundNumber: 2, status: "ended", decision: "approved" }), r({ roundNumber: 3, kind: "ai", status: "completed", decision: "approved" })];
    const s = summarizePipeline(rounds);
    assert.equal(s.state, "ready");
    assert.equal(s.nextRoundNumber, 4);
    assert.equal(s.currentRound, 3);
  });

  it("drafts need action; hold and rejected are their own groups", () => {
    assert.equal(summarizePipeline([r1, r({ roundNumber: 2, status: "draft" })]).state, "draft");
    const hold = summarizePipeline([r1, r({ roundNumber: 2, status: "ended", decision: "hold" })]);
    assert.equal(hold.group, "on_hold");
    const rej = summarizePipeline([r1, r({ roundNumber: 2, status: "ended", decision: "rejected" })]);
    assert.equal(rej.group, "finished");
    assert.equal(rej.label, "Rejected after round 2");
  });

  it("a cancelled manual round is replaced in place; an abandoned AI round is stalled", () => {
    const m = summarizePipeline([r1, r({ roundNumber: 2, status: "cancelled" })]);
    assert.equal(m.state, "ready");
    assert.equal(m.nextRoundNumber, 2);
    const ai = summarizePipeline([r1, r({ roundNumber: 2, kind: "ai", status: "cancelled" })]);
    assert.equal(ai.state, "stalled");
  });
});
