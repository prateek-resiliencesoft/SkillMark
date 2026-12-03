import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  cancelLeftFollowupOnCompletion,
  processDueLeftFollowups,
  scheduleLeftFollowup,
  type QueueDeps,
} from "../src/server/left-followup-queue";
import { fakePostgrest, type Row } from "./helpers/fake-postgrest";

const T0 = Date.parse("2026-12-03T08:50:00.000Z"); // abandon time
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

type Ctx = ReturnType<typeof setup>;
function setup(opts: { missing?: Record<string, string[]>; auto?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    interviews: [{ id: "i1", autoLeftFollowup: opts.auto ?? true }],
    candidates: [
      {
        id: "c1",
        inviteToken: "tok1",
        expiresAt: iso(T0 + 5 * 24 * 60 * MIN),
        followupSentToken: null,
        followupSentAt: null,
        decisionStatus: "none",
        followupDueAt: null,
        followupDueSessionId: null,
        followupDueToken: null,
        revokedInviteTokens: [],
        sessionId: "s1",
      },
    ],
    sessions: [
      {
        id: "s1",
        candidateId: "c1",
        interviewId: "i1",
        status: "ABANDONED",
        createdAt: iso(T0 - 20 * MIN),
        supersededAt: null,
        lastHeartbeatAt: iso(T0 - 1 * MIN),
        lastActivityAt: iso(T0 - 1 * MIN),
      },
    ],
  };
  const fake = fakePostgrest(tables, { missingColumns: opts.missing });
  const state = { now: T0, sent: [] as string[], audits: [] as string[], sendResult: "sent" as "sent" | "failed" | "skipped" };
  const deps: QueueDeps = {
    db: fake.db,
    now: () => state.now,
    delayMs: 30 * MIN,
    log: { info() {}, warn() {}, error() {} },
    send: async (sid) => {
      state.sent.push(sid);
      return { status: state.sendResult };
    },
    audit: async (_sid, msg) => {
      state.audits.push(msg);
    },
  };
  const cand = () => tables.candidates[0];
  const sess = (id: string) => tables.sessions.find((s) => s.id === id)!;
  return { deps, state, tables, cand, sess };
}

describe("delayed follow-up", () => {
  let c: Ctx;
  beforeEach(() => {
    c = setup();
  });

  it("abandon only schedules: nothing is sent immediately", async () => {
    const r = await scheduleLeftFollowup(c.deps, "s1");
    assert.equal(r.scheduled, true);
    assert.equal(c.state.sent.length, 0);
    assert.equal(c.cand().followupDueAt, iso(T0 + 30 * MIN));
    assert.equal(c.cand().followupDueSessionId, "s1");
    assert.equal(c.cand().followupDueToken, "tok1");
    // A sweep before it is due does nothing.
    c.state.now = T0 + 29 * MIN;
    const early = await processDueLeftFollowups(c.deps);
    assert.deepEqual([early.due, early.sent], [0, 0]);
    assert.equal(c.state.sent.length, 0);
  });

  it("sends once when due and still gone, clearing the pending state", async () => {
    await scheduleLeftFollowup(c.deps, "s1");
    c.state.now = T0 + 31 * MIN;
    const r = await processDueLeftFollowups(c.deps);
    assert.deepEqual([r.due, r.taken, r.sent, r.skipped], [1, 1, 1, 0]);
    assert.deepEqual(c.state.sent, ["s1"]);
    assert.equal(c.cand().followupDueAt, null);
    // Idempotent: another sweep (or a restart) finds nothing to do.
    const again = await processDueLeftFollowups(c.deps);
    assert.equal(again.due, 0);
    assert.equal(c.state.sent.length, 1);
  });

  it("is safe against two sweeps racing: only the one that takes the row sends", async () => {
    await scheduleLeftFollowup(c.deps, "s1");
    c.state.now = T0 + 31 * MIN;
    const [a, b] = await Promise.all([processDueLeftFollowups(c.deps), processDueLeftFollowups(c.deps)]);
    assert.equal(a.sent + b.sent, 1);
    assert.equal(c.state.sent.length, 1);
  });

  it("skips and clears when the candidate completed in a later session", async () => {
    await scheduleLeftFollowup(c.deps, "s1");
    c.tables.sessions.push({ id: "s2", candidateId: "c1", interviewId: "i1", status: "COMPLETED", createdAt: iso(T0 + 5 * MIN) });
    c.state.now = T0 + 31 * MIN;
    const r = await processDueLeftFollowups(c.deps);
    assert.deepEqual([r.sent, r.skipped], [0, 1]);
    assert.equal(c.state.sent.length, 0);
    assert.equal(c.cand().followupDueAt, null);
    assert.ok(c.state.audits.some((m) => /skipped \(completed\)/.test(m)));
  });

  it("skips when a newer session exists (candidate reopened the link)", async () => {
    await scheduleLeftFollowup(c.deps, "s1");
    c.tables.sessions.push({ id: "s2", candidateId: "c1", interviewId: "i1", status: "IN_PROGRESS", createdAt: iso(T0 + 2 * MIN) });
    c.state.now = T0 + 31 * MIN;
    const r = await processDueLeftFollowups(c.deps);
    assert.equal(r.skipped, 1);
    assert.equal(c.state.sent.length, 0);
  });

  it("skips on a revoked/rotated link, an expired link, recent activity, or auto turned off", async () => {
    const cases: Array<[string, () => void]> = [
      ["token", () => (c.cand().inviteToken = "tok2")],
      ["expired", () => (c.cand().expiresAt = iso(T0 + 10 * MIN))],
      ["activity", () => (c.sess("s1").lastHeartbeatAt = iso(T0 + 12 * MIN))],
      ["auto off", () => (c.tables.interviews[0].autoLeftFollowup = false)],
    ];
    for (const [name, mutate] of cases) {
      c = setup();
      await scheduleLeftFollowup(c.deps, "s1");
      mutate();
      c.state.now = T0 + 31 * MIN;
      const r = await processDueLeftFollowups(c.deps);
      assert.equal(r.sent, 0, name);
      assert.equal(r.skipped, 1, name);
      assert.equal(c.state.sent.length, 0, name);
      assert.equal(c.cand().followupDueAt, null, `${name}: pending cleared`);
    }
  });

  it("does not schedule when auto follow-up is off or the link was already followed up", async () => {
    assert.equal((await scheduleLeftFollowup(setup({ auto: false }).deps, "s1")).reason, "auto_off");
    c.cand().followupSentToken = "tok1";
    assert.equal((await scheduleLeftFollowup(c.deps, "s1")).reason, "already_sent");
    assert.equal(c.cand().followupDueAt, null);
  });

  it("without migration 58 nothing is scheduled or sent (no immediate fallback)", async () => {
    const m = setup({ missing: { candidates: ["followupDueAt", "followupDueSessionId", "followupDueToken"] } });
    assert.equal((await scheduleLeftFollowup(m.deps, "s1")).reason, "columns_missing");
    m.state.now = T0 + 31 * MIN;
    assert.equal((await processDueLeftFollowups(m.deps)).due, 0);
    assert.equal(m.state.sent.length, 0);
  });
});

describe("cancel on completion", () => {
  it("clears the pending follow-up when the abandoned session completes late", async () => {
    const c = setup();
    await scheduleLeftFollowup(c.deps, "s1");
    c.sess("s1").status = "COMPLETED"; // late ABANDONED → COMPLETED
    const r = await cancelLeftFollowupOnCompletion(c.deps, "s1");
    assert.equal(r.cancelled, true);
    assert.equal(c.cand().followupDueAt, null);
    assert.ok(c.state.audits.some((m) => /cancelled/.test(m)));
    c.state.now = T0 + 60 * MIN;
    assert.equal((await processDueLeftFollowups(c.deps)).due, 0);
    assert.equal(c.state.sent.length, 0);
  });

  it("a completion in a later session of the same candidate cancels the earlier abandon's follow-up", async () => {
    const c = setup();
    await scheduleLeftFollowup(c.deps, "s1");
    c.tables.sessions.push({ id: "s3", candidateId: "c1", interviewId: "i1", status: "COMPLETED", createdAt: iso(T0 + 12 * MIN), supersededAt: null });
    const r = await cancelLeftFollowupOnCompletion(c.deps, "s3");
    assert.equal(r.cancelled, true);
    assert.equal(c.cand().followupDueAt, null);
  });

  it("resets followup_sent to none when the candidate completes after a follow-up was sent (the Shikha case)", async () => {
    const c = setup();
    Object.assign(c.cand(), { followupSentAt: iso(T0), followupSentToken: "tok1", decisionStatus: "followup_sent" });
    c.tables.sessions.push({ id: "s3", candidateId: "c1", interviewId: "i1", status: "COMPLETED", createdAt: iso(T0 + 12 * MIN), supersededAt: null });
    const r = await cancelLeftFollowupOnCompletion(c.deps, "s3");
    assert.equal(r.decisionReset, true);
    assert.equal(c.cand().decisionStatus, "none");
    assert.ok(c.state.audits.some((m) => /reset from 'Follow-up sent'/.test(m)));
  });

  it("never overrides an approve / reject decision or a manual followup_sent with no WhatsApp sent", async () => {
    for (const [decision, sent] of [["approved", true], ["rejected", true], ["followup_sent", false]] as const) {
      const c = setup();
      Object.assign(c.cand(), { decisionStatus: decision, followupSentAt: sent ? iso(T0) : null, followupSentToken: sent ? "tok1" : null });
      c.sess("s1").status = "COMPLETED";
      const r = await cancelLeftFollowupOnCompletion(c.deps, "s1");
      assert.equal(r.decisionReset, false, decision);
      assert.equal(c.cand().decisionStatus, decision);
    }
  });

  it("does nothing for a session that is not completed", async () => {
    const c = setup();
    await scheduleLeftFollowup(c.deps, "s1");
    const r = await cancelLeftFollowupOnCompletion(c.deps, "s1"); // still ABANDONED
    assert.equal(r.cancelled, false);
    assert.ok(c.cand().followupDueAt);
  });

  it("still resets the decision on a database without migration 58", async () => {
    const c = setup({ missing: { candidates: ["followupDueAt", "followupDueSessionId", "followupDueToken"] } });
    Object.assign(c.cand(), { followupSentAt: iso(T0), followupSentToken: "tok1", decisionStatus: "followup_sent" });
    c.sess("s1").status = "COMPLETED";
    assert.equal((await cancelLeftFollowupOnCompletion(c.deps, "s1")).decisionReset, true);
  });
});
