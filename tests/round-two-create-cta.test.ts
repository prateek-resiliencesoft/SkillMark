import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { roundTwoCta } from "@/lib/round-two/create-cta";

const base = { approved: true, latest: null, canManage: true, hasCandidate: true };

describe("Create Round 2 button on the session details screen", () => {
  it("shows Create when approved, no Round 2 yet and the user can manage", () => {
    assert.equal(roundTwoCta(base), "create");
    assert.equal(roundTwoCta({ ...base, latest: { status: "draft" } }), "create", "an unsent draft is not a Round 2 yet");
  });

  it("hides it when not approved, no permission, still loading, or no candidate record", () => {
    assert.equal(roundTwoCta({ ...base, approved: false }), null);
    assert.equal(roundTwoCta({ ...base, canManage: false }), null);
    assert.equal(roundTwoCta({ ...base, canManage: undefined }), null);
    assert.equal(roundTwoCta({ ...base, hasCandidate: false }), null);
  });

  it("links to an existing Round 2 instead of creating a duplicate", () => {
    for (const status of ["scheduled", "live", "ended"]) {
      assert.equal(roundTwoCta({ ...base, latest: { status } }), "open", status);
    }
  });

  it("offers the existing Reschedule for a cancelled or no-show Round 2", () => {
    assert.equal(roundTwoCta({ ...base, latest: { status: "cancelled" } }), "reschedule");
    assert.equal(roundTwoCta({ ...base, latest: { status: "no_show" } }), "reschedule");
    assert.equal(roundTwoCta({ ...base, canManage: false, latest: { status: "cancelled" } }), "open");
    assert.equal(roundTwoCta({ ...base, approved: false, latest: { status: "cancelled" } }), null);
  });

  it("the session screen adds the next round from its rounds timeline (one planner host)", () => {
    const ui = readFileSync("src/components/interview/interview-results.tsx", "utf8");
    assert.match(ui, /<SessionRoundsProvider/);
    assert.match(ui, /openPlanner\(\{ kind: "manual", approveRound1: true \}\)/);
    assert.match(ui, /canAddNextRound\(rounds\)/);
    const router = readFileSync("src/server/routers/roundTwo.ts", "utf8");
    assert.match(router, /createEligibility:[\s\S]*?isProjectManager\(/);
    const sheet = readFileSync("src/components/round-two/create-round-two-sheet.tsx", "utf8");
    assert.match(sheet, /useRefreshRounds\(\)/);
    assert.match(readFileSync("src/hooks/use-refresh-rounds.ts", "utf8"), /roundsForCandidate\.invalidate\(\)/);
  });

  it("session screen keeps one stable root with the planner sheets outside the swapped content", () => {
    const src = readFileSync("src/components/interview/interview-results.tsx", "utf8");
    assert.match(src, /<SessionRoundsProvider value=\{rounds\}>/);
    assert.doesNotMatch(src, /useRoundTwoCta|CreateRoundTwoBanner|approveAndNotifyOnSchedule/);
    assert.match(src, /lg:sticky lg:top-4/);
  });
});
