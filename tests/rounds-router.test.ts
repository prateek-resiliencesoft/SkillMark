import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (p: string) => readFileSync(p, "utf8");

describe("next rounds wiring (source shape)", () => {
  it("registers the rounds router", () => {
    assert.match(read("src/server/routers/_app.ts"), /rounds:\s*roundsRouter/);
  });

  it("createDraft gates on the previous round and links candidate_rounds", () => {
    const src = read("src/server/routers/roundTwo.ts");
    assert.match(src, /canAddNextRound/);
    assert.match(src, /from\("candidate_rounds"\)/);
    assert.match(src, /return \{ id: [^}]*roundNumber/);
  });

  it("hides hidden round interviews from the interview list and options", () => {
    const src = read("src/server/routers/interview.ts");
    assert.ok((src.match(/\.is\("roundOwnerCandidateId", null\)/g) ?? []).length >= 2);
  });

  it("decisions and queue are exposed on the rounds router", () => {
    const src = read("src/server/routers/rounds.ts");
    for (const name of ["timeline", "createAi", "saveAiPlan", "sendAiInvite", "cancelAi", "queue", "list", "decide", "generateSummary"]) {
      assert.match(src, new RegExp(`\\b${name}:`), name);
    }
  });

  it("pipeline, bulk and reject-notice procedures are exposed on the rounds router", () => {
    const src = read("src/server/routers/rounds.ts");
    for (const name of ["pipeline", "bulkDecide", "bulkAddAi", "notifyRejected"]) {
      assert.match(src, new RegExp(`\\b${name}:`), name);
    }
  });

  it("the next rounds page is the split-pane workspace", () => {
    const page = read("src/app/(dashboard)/round-two/page.tsx");
    assert.match(page, /trpc\.rounds\.pipeline/);
    assert.match(page, /CandidateList/);
    assert.match(page, /CandidatePane/);
    assert.match(page, /BulkPane/);
  });

  it("other screens keep the next-rounds panel and sheet API", () => {
    assert.match(read("src/components/rounds/next-rounds-panel.tsx"), /export function NextRoundsPanel/);
    assert.match(read("src/components/rounds/ai-round-sheet.tsx"), /export function AiRoundSheet/);
  });

  it("approve + create is one server call and sends nothing", () => {
    const src = read("src/server/routers/roundTwo.ts");
    assert.match(src, /approveRound1: z\.boolean\(\)\.optional\(\)/);
    assert.match(src, /approveRound1Silently/);
    assert.match(src, /requireDecisionManager/);
    const helper = read("src/server/rounds/round1-approval.ts");
    assert.doesNotMatch(helper, /sendApprovalShortlist|sendWhatsapp|sendEmail|import .*messaging/);
  });

  it("decisions are locked once a later round exists (server)", () => {
    const rounds = read("src/server/routers/rounds.ts");
    assert.match(rounds, /decisionLockReason/);
    const session = read("src/server/routers/session.ts");
    assert.match(session, /round1LockReason/);
    assert.match(session, /\breopenReview:/);
  });

  it("manual drafts are removed with cancel semantics, never deleted", () => {
    const src = read("src/server/routers/rounds.ts");
    const start = src.indexOf("removeManualDraft:");
    assert.ok(start > 0);
    const body = src.slice(start, src.indexOf("extendAiInvite:", start));
    assert.match(body, /status: "cancelled"/);
    assert.match(body, /cancelledAt/);
    assert.doesNotMatch(body, /\.delete\(/);
  });

});
