import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  candidateAccessMessage,
  candidateRoundAccess,
  formatCountdown,
  nextAccessCheckMs,
} from "../src/lib/round-two/candidate-access";

// 15 Dec 2026, 11:00 IST = 05:30 UTC
const START = "2026-12-15T05:30:00.000Z";
const startMs = Date.parse(START);
const round = (status: string, scheduledAt: string | null = START, durationMin = 45) => ({ status, scheduledAt, durationMin });

describe("candidateRoundAccess", () => {
  it("before the scheduled time → waiting room with time left", () => {
    const a = candidateRoundAccess(round("scheduled"), startMs - 90 * 60_000);
    assert.equal(a.state, "waiting");
    assert.equal(a.msUntilOpen, 90 * 60_000);
    assert.equal(a.opensAt, START);
  });

  it("a day early (link opened on 14 Dec) → waiting", () => {
    assert.equal(candidateRoundAccess(round("scheduled"), startMs - 24 * 3600_000).state, "waiting");
  });

  it("host already live but still before the time → waiting (time is enforced)", () => {
    assert.equal(candidateRoundAccess(round("live"), startMs - 60_000).state, "waiting");
  });

  it("exactly at the scheduled time → open", () => {
    const a = candidateRoundAccess(round("scheduled"), startMs);
    assert.equal(a.state, "open");
    assert.equal(a.msUntilOpen, 0);
  });

  it("late, inside start + duration (existing rule) → open", () => {
    assert.equal(candidateRoundAccess(round("scheduled"), startMs + 44 * 60_000).state, "open");
  });

  it("never started and past start + duration (isRoundExpired) → expired", () => {
    assert.equal(candidateRoundAccess(round("scheduled"), startMs + 46 * 60_000).state, "expired");
  });

  it("live round long after the start → open (late join until the host ends / auto-close)", () => {
    assert.equal(candidateRoundAccess(round("live"), startMs + 120 * 60_000).state, "open");
  });

  it("cancelled → cancelled", () => {
    assert.equal(candidateRoundAccess(round("cancelled"), startMs - 1000).state, "cancelled");
  });

  it("ended → completed (no re-entry); no_show → expired", () => {
    assert.equal(candidateRoundAccess(round("ended"), startMs + 1000).state, "completed");
    assert.equal(candidateRoundAccess(round("no_show"), startMs + 1000).state, "expired");
  });

  it("missing / draft / unknown → invalid", () => {
    assert.equal(candidateRoundAccess(null).state, "invalid");
    assert.equal(candidateRoundAccess(round("draft")).state, "invalid");
    assert.equal(candidateRoundAccess(round("weird")).state, "invalid");
  });

  it("no scheduled time → open as before (backward compatible)", () => {
    assert.equal(candidateRoundAccess(round("scheduled", null), 0).state, "open");
    assert.equal(candidateRoundAccess(round("live", null), 0).state, "open");
  });

  it("timezone: an IST offset timestamp is the same instant", () => {
    const a = candidateRoundAccess(round("scheduled", "2026-12-15T11:00:00+05:30"), startMs - 1000);
    assert.equal(a.state, "waiting");
    assert.equal(a.msUntilOpen, 1000);
    assert.equal(a.opensAt, START);
  });
});

describe("waiting-room helpers", () => {
  it("formats the countdown", () => {
    assert.equal(formatCountdown(0), "00m 00s");
    assert.equal(formatCountdown(65_000), "01m 05s");
    assert.equal(formatCountdown(3 * 3600_000 + 4 * 60_000 + 5000), "03h 04m 05s");
    assert.equal(formatCountdown(2 * 86400_000 + 3600_000), "2d 01h 00m 00s");
  });
  it("re-checks every minute, right at zero, and keeps polling after", () => {
    assert.equal(nextAccessCheckMs(10 * 60_000), 60_000);
    assert.equal(nextAccessCheckMs(5_000), 5_500);
    assert.equal(nextAccessCheckMs(100), 1_000);
    assert.equal(nextAccessCheckMs(0), 5_000);
  });
  it("has a message for every blocked state", () => {
    for (const s of ["waiting", "cancelled", "completed", "expired", "invalid"] as const) assert.ok(candidateAccessMessage(s).length > 10);
  });
});

describe("candidate join API enforces the schedule (source check)", () => {
  const src = fs.readFileSync(new URL("../src/app/api/round-two/candidate/route.ts", import.meta.url), "utf8");
  it("checks access before minting a room token", () => {
    const post = src.slice(src.indexOf("export async function POST"));
    const check = post.indexOf('if (access.state !== "open")');
    assert.ok(check > 0, "POST checks candidateRoundAccess");
    assert.ok(check < post.indexOf("mintRoomToken("), "check happens before the token is minted");
    assert.match(post, /"NOT_STARTED"/);
  });
  it("GET returns server time and the access decision", () => {
    assert.match(src, /serverNow: new Date\(now\)\.toISOString\(\)/);
    assert.match(src, /access: candidateRoundAccess\(/);
  });
});
