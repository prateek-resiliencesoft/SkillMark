/**
 * Org access control: permission catalogue, presets, can(), overrides, project elevation and
 * the rules for who may change access.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accessChangeError,
  ALL_PERMISSIONS,
  can,
  DEFAULT_PRESETS,
  effectivePermissions,
  memberChangeError,
  PRESET_INFO,
  presetPermissions,
  sanitizeOverrides,
  sanitizeRoleConfig,
  type Permission,
} from "../src/lib/org-permissions";

const has = (set: Set<Permission>, ...p: Permission[]) => p.every((x) => set.has(x));

describe("default presets keep the old role behaviour", () => {
  it("owner has everything, including billing", () => {
    assert.equal(effectivePermissions({ role: "OWNER" }).size, ALL_PERMISSIONS.length);
    assert.equal(effectivePermissions({ role: "MEMBER", isOwner: true }).size, ALL_PERMISSIONS.length);
  });
  it("admin runs the org but has no billing", () => {
    const p = effectivePermissions({ role: "ADMIN" });
    assert.ok(has(p, "members.manage", "settings.manage", "ai_keys.manage", "projects.manage", "interviews.edit_any", "batches.delete", "data.export"));
    assert.ok(!p.has("billing.manage"));
  });
  it("member does interview work and decisions but no org admin", () => {
    const p = effectivePermissions({ role: "MEMBER" });
    assert.ok(has(p, "interviews.create", "interviews.edit", "interviews.delete", "batches.manage", "candidates.manage", "decisions.manage", "round2.manage", "reports.customize"));
    for (const x of ["interviews.edit_any", "batches.delete", "members.manage", "settings.manage", "ai_keys.manage", "projects.manage", "billing.manage"] as Permission[]) {
      assert.ok(!p.has(x), x);
    }
  });
  it("viewer is read-only", () => {
    assert.deepEqual([...effectivePermissions({ role: "VIEWER" })].sort(), ["batches.view", "interviews.view", "sessions.view"]);
  });
  it("presets are nested: viewer ⊂ member ⊂ admin ⊂ owner", () => {
    const v = presetPermissions("VIEWER"), m = presetPermissions("MEMBER"), a = presetPermissions("ADMIN"), o = presetPermissions("OWNER");
    for (const p of v) assert.ok(m.has(p));
    for (const p of m) assert.ok(a.has(p));
    for (const p of a) assert.ok(o.has(p));
  });
});

describe("Recruiter / Batch operator preset", () => {
  const op = { role: "MEMBER" as const, preset: "BATCH_OPERATOR" as const };
  it("can add resumes, create interviews for the batch and monitor sessions", () => {
    for (const p of ["batches.view", "batches.manage", "candidates.manage", "interviews.create", "interviews.view", "sessions.view"] as Permission[]) {
      assert.ok(can(op, p), p);
    }
  });
  it("cannot decide, delete, or touch settings, members, AI keys or billing", () => {
    for (const p of ["decisions.manage", "round2.manage", "interviews.delete", "batches.delete", "candidates.delete", "sessions.delete", "members.manage", "settings.manage", "ai_keys.manage", "billing.manage", "data.export", "projects.manage", "interviews.edit_any"] as Permission[]) {
      assert.ok(!can(op, p), p);
    }
  });
  it("is based on the Member role", () => {
    assert.equal(PRESET_INFO.BATCH_OPERATOR.baseRole, "MEMBER");
    assert.ok(DEFAULT_PRESETS.BATCH_OPERATOR.length > 0);
  });
});

describe("org customisation, overrides and project elevation", () => {
  it("org config replaces a preset; OWNER entries and unknown permissions are ignored", () => {
    const cfg = sanitizeRoleConfig({ MEMBER: ["sessions.view", "nope"], OWNER: [], BOGUS: ["x"] });
    assert.deepEqual(cfg, { MEMBER: ["sessions.view"] });
    assert.deepEqual([...effectivePermissions({ role: "MEMBER" }, cfg)], ["sessions.view"]);
    assert.equal(effectivePermissions({ role: "OWNER" }, { ...cfg }).size, ALL_PERMISSIONS.length);
    assert.deepEqual(sanitizeRoleConfig(null), {});
    assert.deepEqual(sanitizeRoleConfig([1]), {});
  });
  it("grants add and revokes remove; grant wins a conflict", () => {
    const p = effectivePermissions({ role: "VIEWER", overrides: { grant: ["batches.manage"], revoke: ["interviews.view"] } });
    assert.ok(p.has("batches.manage"));
    assert.ok(!p.has("interviews.view"));
    assert.deepEqual(sanitizeOverrides({ grant: ["sessions.view"], revoke: ["sessions.view", "bad"] }), { grant: ["sessions.view"] });
    assert.deepEqual(sanitizeOverrides("x"), {});
  });
  it("a higher project role lifts a member to that role's preset; a lower one doesn't reduce", () => {
    assert.ok(can({ role: "MEMBER", projectRole: "ADMIN" }, "interviews.edit_any"));
    assert.ok(can({ role: "ADMIN", projectRole: "VIEWER" }, "members.manage"));
    assert.ok(!can({ role: "VIEWER", projectRole: "VIEWER" }, "interviews.create"));
  });
  it("owner overrides cannot take anything away from the owner", () => {
    assert.ok(can({ role: "OWNER", overrides: { revoke: ["billing.manage"] } }, "billing.manage"));
  });
});

describe("who can change access (escalation)", () => {
  it("only the owner changes access, and never the owner's own access", () => {
    assert.equal(accessChangeError({ role: "OWNER" }, { role: "MEMBER" }, { preset: "BATCH_OPERATOR" }), null);
    assert.match(accessChangeError({ role: "ADMIN" }, { role: "MEMBER" }, { preset: "VIEWER" }) ?? "", /Only the organization owner/);
    assert.match(accessChangeError({ role: "ADMIN" }, { role: "ADMIN" }, { preset: "ADMIN" }) ?? "", /Only the organization owner/);
    assert.match(accessChangeError({ role: "OWNER" }, { role: "OWNER" }, { preset: "MEMBER" }) ?? "", /owner's access/);
    assert.match(accessChangeError({ role: "OWNER" }, { role: "MEMBER" }, { preset: "OWNER" }) ?? "", /Ownership/);
  });
  it("member managers can't raise roles above their own, touch higher ranks or themselves", () => {
    assert.equal(memberChangeError({ role: "OWNER" }, { newRole: "OWNER", self: true }), null);
    assert.equal(memberChangeError({ role: "ADMIN" }, { targetRole: "MEMBER", newRole: "VIEWER" }), null);
    assert.ok(memberChangeError({ role: "ADMIN" }, { newRole: "OWNER" }));
    assert.ok(memberChangeError({ role: "ADMIN" }, { targetRole: "OWNER" }));
    assert.ok(memberChangeError({ role: "ADMIN" }, { targetRole: "MEMBER", newRole: "MEMBER", self: true }));
    assert.ok(memberChangeError({ role: "MEMBER" }, { newRole: "ADMIN" }));
    assert.ok(memberChangeError({ role: "MEMBER" }, { targetRole: "ADMIN" }));
    assert.equal(memberChangeError({ role: "MEMBER" }, { newRole: "MEMBER", targetRole: "VIEWER" }), null);
  });
});
