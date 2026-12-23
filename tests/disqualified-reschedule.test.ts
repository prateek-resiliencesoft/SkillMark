import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import {
  buildRescheduledCandidatePatch,
  disqualifiedRescheduleEligibility,
  isOrgAdminRole,
} from "../src/lib/disqualified-reschedule";

const t = (o: Partial<Parameters<typeof disqualifiedRescheduleEligibility>[0]> = {}) => ({
  status: "DISQUALIFIED",
  supersededAt: null,
  candidateSessionId: "s1",
  sessionId: "s1",
  hasCandidate: true,
  ...o,
});

describe("admin gate", () => {
  it("only OWNER and ADMIN are admins", () => {
    assert.equal(isOrgAdminRole("OWNER"), true);
    assert.equal(isOrgAdminRole("ADMIN"), true);
    for (const r of ["MEMBER", "VIEWER", "owner", "", null, undefined]) assert.equal(isOrgAdminRole(r), false, String(r));
  });
});

describe("disqualifiedRescheduleEligibility", () => {
  it("disqualified, current attempt → allowed", () => {
    assert.deepEqual(disqualifiedRescheduleEligibility(t()), { ok: true });
    assert.deepEqual(disqualifiedRescheduleEligibility(t({ candidateSessionId: null })), { ok: true });
  });
  it("other statuses → refused", () => {
    for (const s of ["COMPLETED", "IN_PROGRESS", "ABANDONED", "NOT_STARTED", null]) {
      assert.deepEqual(disqualifiedRescheduleEligibility(t({ status: s })), { ok: false, reason: "not_disqualified" });
    }
  });
  it("already superseded → refused", () => {
    assert.deepEqual(disqualifiedRescheduleEligibility(t({ supersededAt: "2026-12-23T00:00:00Z" })), { ok: false, reason: "superseded" });
  });
  it("candidate already on a newer attempt → refused", () => {
    assert.deepEqual(disqualifiedRescheduleEligibility(t({ candidateSessionId: "s2" })), { ok: false, reason: "newer_attempt" });
  });
  it("no candidate invite → refused", () => {
    assert.deepEqual(disqualifiedRescheduleEligibility(t({ hasCandidate: false })), { ok: false, reason: "no_candidate" });
  });
});

describe("buildRescheduledCandidatePatch", () => {
  it("rotates the token, revokes the old one, detaches the session and resets the decision", () => {
    const p = buildRescheduledCandidatePatch({ inviteToken: "old", revokedInviteTokens: ["older"] }, "new", "2026-12-30T00:00:00Z", "NOW");
    assert.deepEqual(p, {
      inviteToken: "new",
      revokedInviteTokens: ["older", "old"],
      sessionId: null,
      scheduledAt: null,
      expiresAt: "2026-12-30T00:00:00Z",
      decisionStatus: "none",
      updatedAt: "NOW",
    });
  });
  it("does not duplicate a revoked token", () => {
    assert.deepEqual(buildRescheduledCandidatePatch({ inviteToken: "old", revokedInviteTokens: ["old"] }, "new", null).revokedInviteTokens, ["old"]);
  });
});

describe("server enforcement (source check)", () => {
  const src = fs.readFileSync(new URL("../src/server/routers/session.ts", import.meta.url), "utf8");
  const proc = src.slice(src.indexOf("rescheduleDisqualified:"), src.indexOf("rescheduleDisqualified:") + 5000);
  it("checks the org admin role and eligibility on the server", () => {
    assert.match(proc, /!isOrgAdminRole\(membership\.role\)/);
    assert.match(proc, /disqualifiedRescheduleEligibility\(/);
    assert.match(proc, /\.eq\("status", "DISQUALIFIED"\)\s*\.is\("supersededAt", null\)/);
  });
  it("does not send email or WhatsApp", () => {
    assert.doesNotMatch(proc.slice(0, proc.indexOf("return { inviteLink")), /sendCandidateInvite|Whatsapp|Email/);
  });
});
