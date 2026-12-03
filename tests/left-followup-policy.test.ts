import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_LEFT_FOLLOWUP_DELAY_MINUTES,
  decideDueFollowup,
  followupSessionRefusal,
  leftFollowupDelayMs,
  type DueFollowupInput,
} from "../src/lib/left-followup-policy";

const NOW = Date.parse("2026-12-03T09:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

describe("leftFollowupDelayMs", () => {
  it("defaults to 30 minutes", () => {
    assert.equal(DEFAULT_LEFT_FOLLOWUP_DELAY_MINUTES, 30);
    assert.equal(leftFollowupDelayMs(undefined), 30 * MIN);
    assert.equal(leftFollowupDelayMs(""), 30 * MIN);
    assert.equal(leftFollowupDelayMs("abc"), 30 * MIN);
    assert.equal(leftFollowupDelayMs("-5"), 30 * MIN);
  });
  it("reads minutes from the env value and clamps to 7 days", () => {
    assert.equal(leftFollowupDelayMs("45"), 45 * MIN);
    assert.equal(leftFollowupDelayMs("0"), 0);
    assert.equal(leftFollowupDelayMs("99999999"), 7 * 24 * 60 * MIN);
  });
});

describe("followupSessionRefusal (manual + scheduled guard)", () => {
  it("allows the abandoned latest session", () => {
    assert.equal(followupSessionRefusal({ session: { id: "s1", status: "ABANDONED" }, latest: { id: "s1", status: "ABANDONED" } }), null);
  });
  it("refuses a completed candidate with a clear message", () => {
    const r = followupSessionRefusal({ session: { id: "s1", status: "COMPLETED" }, latest: { id: "s1", status: "COMPLETED" } });
    assert.equal(r?.reason, "completed");
    assert.match(r?.message ?? "", /already completed/);
  });
  it("refuses a candidate who is in the interview", () => {
    const r = followupSessionRefusal({ session: { id: "s1", status: "IN_PROGRESS" }, latest: { id: "s1", status: "IN_PROGRESS" } });
    assert.equal(r?.reason, "in_progress");
    assert.match(r?.message ?? "", /in the interview/);
  });
  it("refuses when a newer session exists (completed or not)", () => {
    const abandoned = { id: "s1", status: "ABANDONED" };
    assert.equal(followupSessionRefusal({ session: abandoned, latest: { id: "s2", status: "COMPLETED" } })?.reason, "completed");
    assert.equal(followupSessionRefusal({ session: abandoned, latest: { id: "s2", status: "IN_PROGRESS" } })?.reason, "newer_session");
  });
});

describe("decideDueFollowup", () => {
  const dueAt = iso(NOW - MIN);
  const base = (over: Partial<DueFollowupInput> = {}): DueFollowupInput => ({
    nowMs: NOW,
    delayMs: 30 * MIN,
    dueAt,
    dueToken: "tok1",
    candidate: { inviteToken: "tok1", expiresAt: iso(NOW + 24 * 60 * MIN), followupSentToken: null },
    revokedTokens: [],
    dueSession: {
      id: "s1",
      status: "ABANDONED",
      supersededAt: null,
      lastHeartbeatAt: iso(NOW - 40 * MIN),
      lastActivityAt: iso(NOW - 41 * MIN),
    },
    latest: { id: "s1", status: "ABANDONED" },
    autoLeftFollowup: true,
    ...over,
  });
  const reason = (i: DueFollowupInput) => {
    const d = decideDueFollowup(i);
    return d.action === "send" ? "send" : d.reason;
  };

  it("sends when the candidate is still gone", () => {
    assert.equal(reason(base()), "send");
  });
  it("skips when the candidate completed later in a newer session", () => {
    assert.equal(reason(base({ latest: { id: "s2", status: "COMPLETED" } })), "completed");
  });
  it("skips when a newer attempt exists or the session was superseded by a reopen", () => {
    assert.equal(reason(base({ latest: { id: "s2", status: "IN_PROGRESS" } })), "newer_session");
    assert.equal(reason(base({ dueSession: { id: "s1", status: "ABANDONED", supersededAt: iso(NOW - 5 * MIN) } })), "superseded");
  });
  it("skips when the abandoned session itself completed late (ABANDONED → COMPLETED)", () => {
    assert.equal(reason(base({ dueSession: { id: "s1", status: "COMPLETED" }, latest: { id: "s1", status: "COMPLETED" } })), "completed");
  });
  it("skips on a heartbeat or activity inside the delay window, ignores trailing writes", () => {
    assert.equal(reason(base({ dueSession: { id: "s1", status: "ABANDONED", lastHeartbeatAt: iso(NOW - 10 * MIN) } })), "recent_activity");
    assert.equal(reason(base({ dueSession: { id: "s1", status: "ABANDONED", lastActivityAt: iso(NOW - 29 * MIN) } })), "recent_activity");
    // scheduled = dueAt − delay = NOW − 31 min; a write 2 s later is the abandon's own tail.
    assert.equal(reason(base({ dueSession: { id: "s1", status: "ABANDONED", lastActivityAt: iso(NOW - 31 * MIN + 2_000) } })), "send");
  });
  it("skips an expired or replaced link, and when auto follow-up was turned off", () => {
    assert.equal(reason(base({ candidate: { inviteToken: "tok1", expiresAt: iso(NOW - 1) } })), "link_expired");
    assert.equal(reason(base({ candidate: { inviteToken: "tok2", expiresAt: null } })), "token_changed");
    assert.equal(reason(base({ revokedTokens: ["tok1"] })), "token_changed");
    assert.equal(reason(base({ autoLeftFollowup: false })), "auto_off");
    assert.equal(reason(base({ autoLeftFollowup: null })), "auto_off");
  });
  it("skips when this link already got a follow-up", () => {
    assert.equal(reason(base({ candidate: { inviteToken: "tok1", followupSentToken: "tok1" } })), "already_sent");
  });
});
