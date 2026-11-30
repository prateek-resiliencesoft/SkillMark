/** UI gating: which pages/nav entries a user's permissions allow (pure helper). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { effectivePermissions, type Permission } from "../src/lib/org-permissions";
import { canOpenRoute, routePermission, visibleNav } from "../src/lib/permission-gates";

const canFor = (perms: Set<Permission>) => (p: Permission) => perms.has(p);
const batchOperator = canFor(effectivePermissions({ role: "MEMBER", preset: "BATCH_OPERATOR" }));
const owner = canFor(effectivePermissions({ role: "OWNER" }));
const member = canFor(effectivePermissions({ role: "MEMBER" }));

describe("route permissions", () => {
  it("maps pages to permissions", () => {
    assert.equal(routePermission("/round-two"), "round2.manage");
    assert.equal(routePermission("/round-two/abc"), "round2.manage");
    assert.equal(routePermission("/settings"), "settings.manage");
    assert.equal(routePermission("/settings/access"), null);
    assert.equal(routePermission("/settings/members"), "members.manage");
    assert.equal(routePermission("/settings/ai/studio"), "ai_keys.manage");
    assert.equal(routePermission("/sessions?x=1"), "sessions.view");
    assert.equal(routePermission("/interviews/abc/edit"), "interviews.edit");
    assert.equal(routePermission("/dashboard"), null);
  });

  it("batch operator: batches, sessions, new batch/interview — no Round 2, settings, members, AI keys, questions bank is allowed", () => {
    for (const path of ["/batches", "/batches/123", "/sessions", "/interviews", "/interviews/new", "/interviews/1/results", "/settings/access", "/dashboard"]) {
      assert.ok(canOpenRoute(path, batchOperator), path);
    }
    for (const path of ["/round-two", "/round-two/1", "/settings", "/settings/members", "/settings/ai", "/developers", "/integrations", "/projects/new"]) {
      assert.ok(!canOpenRoute(path, batchOperator), path);
    }
  });

  it("someone who only manages batches can still open the new-batch page", () => {
    const onlyBatches = canFor(new Set<Permission>(["batches.view", "batches.manage", "sessions.view"]));
    assert.ok(canOpenRoute("/interviews/new", onlyBatches));
    assert.ok(!canOpenRoute("/interviews", onlyBatches));
  });

  it("Round 2 switched off for a member hides the Round 2 page", () => {
    const noR2 = canFor(effectivePermissions({ role: "MEMBER", overrides: { revoke: ["round2.manage"] } }));
    assert.ok(!canOpenRoute("/round-two", noR2));
    assert.ok(canOpenRoute("/round-two", member));
  });

  it("owner sees everything; nav is filtered for others", () => {
    const nav = [
      { href: "/dashboard" },
      { href: "/interviews" },
      { href: "/batches" },
      { href: "/sessions" },
      { href: "/round-two" },
      { href: "/questions" },
    ];
    assert.equal(visibleNav(nav, owner).length, nav.length);
    assert.deepEqual(visibleNav(nav, batchOperator).map((n) => n.href), ["/dashboard", "/interviews", "/batches", "/sessions", "/questions"]);
    const viewer = canFor(effectivePermissions({ role: "VIEWER" }));
    assert.deepEqual(visibleNav(nav, viewer).map((n) => n.href), ["/dashboard", "/interviews", "/batches", "/sessions"]);
  });
});
