/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Org access control through the real routers (in-memory PostgREST): a Recruiter / Batch
 * operator can add resumes, create interviews and monitor sessions but cannot decide, delete,
 * or manage settings, AI keys or members; only the owner changes access.
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { ctxFor, memDb } from "./sec-w6-db";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const P = id(11);
const IV = id(21);
const BATCH = id(31);
const CAND = id(41);
const SESSION = id(51);

/** memDb plus no-op versions of the few extra filters the list endpoints use (tiny seed, nothing to filter). */
function withExtraFilters(db: ReturnType<typeof memDb>) {
  const from = db.from.bind(db);
  db.from = (table: string) => {
    const b = from(table);
    for (const f of ["is", "or", "not", "ilike", "filter", "contains", "gt"]) b[f] ??= () => b;
    return b;
  };
  return db;
}

function seed(memberExtra: Record<string, unknown> = {}) {
  return withExtraFilters(memDb({
    profiles: [
      { id: "owner", email: "owner@example.org", name: "Owner" },
      { id: "admin", email: "admin@example.org", name: "Admin" },
      { id: "op", email: "op@example.org", name: "Recruiter" },
      { id: "member", email: "member@example.org", name: "Member" },
    ],
    organizations: [{ id: ORG, status: "ACTIVE", ownerId: "owner", name: "Org", rolePermissions: {} }],
    organization_members: [
      { id: "m1", organizationId: ORG, userId: "owner", role: "OWNER", permissionOverrides: {} },
      { id: "m2", organizationId: ORG, userId: "admin", role: "ADMIN", permissionOverrides: {} },
      { id: "m3", organizationId: ORG, userId: "op", role: "MEMBER", accessPreset: "BATCH_OPERATOR", permissionOverrides: {} },
      { id: "m4", organizationId: ORG, userId: "member", role: "MEMBER", permissionOverrides: {}, ...memberExtra },
    ],
    projects: [{ id: P, organizationId: ORG, name: "P" }],
    project_members: [],
    interviews: [
      {
        id: IV,
        projectId: P,
        userId: "owner",
        title: "Batch interview",
        isActive: true,
        batchId: BATCH,
        createdAt: "2026-11-01T00:00:00.000Z",
        project: { id: P, organizationId: ORG },
      },
    ],
    interview_batches: [{ id: BATCH, projectId: P, name: "Batch", project: { organizationId: ORG } }],
    candidates: [
      { id: CAND, name: "Cand", email: null, profile: {}, interview: { id: IV, projectId: P, project: { id: P, organizationId: ORG } } },
    ],
    sessions: [
      {
        id: SESSION,
        interviewId: IV,
        candidateId: CAND,
        status: "COMPLETED",
        participantName: "Cand",
        createdAt: "2026-11-02T00:00:00.000Z",
        interview: { projectId: P, project: { organizationId: ORG } },
      },
    ],
  }));
}

async function forbidden(p: Promise<unknown>) {
  await assert.rejects(p, (err: any) => {
    assert.equal(err?.code, "FORBIDDEN", `expected FORBIDDEN, got ${err?.code}: ${err?.message}`);
    return true;
  });
}

let m: Record<string, any>;
before(async () => {
  m = {
    perms: await import("../src/server/permissions"),
    batchAccess: await import("../src/server/batch-access"),
    access: (await import("../src/server/routers/access")).accessRouter,
    session: (await import("../src/server/routers/session")).sessionRouter,
    batch: (await import("../src/server/routers/batch")).batchRouter,
    interview: (await import("../src/server/routers/interview")).interviewRouter,
    organization: (await import("../src/server/routers/organization")).organizationRouter,
    aiSettings: (await import("../src/server/routers/aiSettings")).aiSettingsRouter,
    orgMember: (await import("../src/server/routers/orgMember")).orgMemberRouter,
    project: (await import("../src/server/routers/project")).projectRouter,
  };
});

const caller = (router: any, db: ReturnType<typeof memDb>, user: string) => router.createCaller(ctxFor(db, user));

describe("Recruiter / Batch operator", () => {
  it("can add a resume to a batch candidate (CV upload authorisation)", async () => {
    const db = seed();
    const res = await m.batchAccess.authorizeCandidateCvUpload(db, CAND, "op");
    assert.equal(res.ok, true);
  });

  it("has create-interview, batch-manage and session-view permissions", async () => {
    const db = seed();
    for (const p of ["interviews.create", "batches.manage", "candidates.manage", "sessions.view", "batches.view"]) {
      await m.perms.assertCan(db, ORG, "op", p);
    }
    const mine = await caller(m.access, db, "op").myPermissions({ organizationId: ORG });
    assert.equal(mine.isOwner, false);
    assert.equal(mine.preset, "BATCH_OPERATOR");
    assert.ok(mine.permissions.includes("sessions.view"));
    assert.ok(!mine.permissions.includes("decisions.manage"));
  });

  it("can open the batch and sees it as editable but not deletable", async () => {
    const db = seed();
    await m.batchAccess.verifyBatchAccess(db, BATCH, "op");
    const perms = await m.perms.getPermissions(db, ORG, "op", "MEMBER");
    assert.ok(perms.has("batches.manage"));
    assert.ok(!perms.has("batches.delete"));
  });

  it("can list the interview's sessions and the org's interviews (monitoring)", async () => {
    const db = seed();
    const sessions = await caller(m.session, db, "op").listByInterview({ interviewId: IV });
    assert.ok(JSON.stringify(sessions).includes(SESSION));
    const interviews = await caller(m.interview, db, "op").list({ organizationId: ORG });
    assert.ok(JSON.stringify(interviews).includes(IV));
  });

  it("cannot approve/reject, delete, or change settings, AI keys, members or projects", async () => {
    const db = seed();
    await forbidden(caller(m.session, db, "op").setMediaReview({ sessionId: SESSION, action: "approved" }));
    await forbidden(caller(m.batch, db, "op").delete({ id: BATCH }));
    await forbidden(caller(m.interview, db, "op").delete({ id: IV }));
    await forbidden(caller(m.organization, db, "op").update({ id: ORG, name: "Hacked" }));
    await forbidden(caller(m.aiSettings, db, "op").clearProvider({ organizationId: ORG, providerId: "openai" }));
    await forbidden(caller(m.orgMember, db, "op").invite({ organizationId: ORG, email: "x@example.org", role: "MEMBER" }));
    await forbidden(caller(m.project, db, "op").create({ organizationId: ORG, name: "New" }));
    await forbidden(caller(m.access, db, "op").getConfig({ organizationId: ORG }));
    await forbidden(caller(m.access, db, "op").updateMember({ organizationId: ORG, userId: "op", preset: "ADMIN" }));
    assert.equal(db.tables.organizations[0].name, "Org");
    assert.equal(db.tables.interview_batches.length, 1);
    assert.equal((db.tables.organization_members as any[]).find((r: any) => r.userId === "op").role, "MEMBER");
  });
});

describe("add-candidate flow with only batch permissions", () => {
  it("a Viewer granted 'Manage batches' can upload a resume and parse CVs (AI) for the batch", async () => {
    const db = seed({ role: "VIEWER", permissionOverrides: { grant: ["batches.manage"] } });
    const upload = await m.batchAccess.authorizeCandidateCvUpload(db, CAND, "member");
    assert.equal(upload.ok, true);
    const { authorizeAiOrg } = await import("../src/lib/ai/org-access");
    assert.equal(await authorizeAiOrg(db as never, "member", ORG, "MEMBER", "batches.manage"), ORG);
    await assert.rejects(authorizeAiOrg(db as never, "member", ORG, "MEMBER", "interviews.create"));
  });

  it("without 'Manage batches' the same calls are refused", async () => {
    const db = seed({ role: "MEMBER", permissionOverrides: { revoke: ["batches.manage"] } });
    const upload = await m.batchAccess.authorizeCandidateCvUpload(db, CAND, "member");
    assert.equal(upload.ok, false);
    const { authorizeAiOrg } = await import("../src/lib/ai/org-access");
    await assert.rejects(authorizeAiOrg(db as never, "member", ORG, "MEMBER", "batches.manage"));
  });

  it("batch operator can create an application form (interviews.create), not delete-level actions", async () => {
    const db = seed();
    const form = (await import("../src/server/routers/interviewForm")).interviewFormRouter;
    await caller(form, db, "op").create({ organizationId: ORG, projectId: P, name: "Applications" });
    assert.ok((db.tables.interview_forms ?? []).length === 1);
    const viewerDb = seed({ role: "VIEWER" });
    await forbidden(caller(form, viewerDb, "member").create({ organizationId: ORG, projectId: P, name: "Nope" }));
  });
});

describe("only the owner manages access", () => {
  it("owner sets a member to Batch operator; role stays Member; decisions are then denied", async () => {
    const db = seed();
    await caller(m.access, db, "owner").updateMember({ organizationId: ORG, userId: "member", preset: "BATCH_OPERATOR" });
    const row = (db.tables.organization_members as any[]).find((r: any) => r.userId === "member");
    assert.equal(row.role, "MEMBER");
    assert.equal(row.accessPreset, "BATCH_OPERATOR");
    await forbidden(caller(m.session, db, "member").setMediaReview({ sessionId: SESSION, action: "declined" }));
  });

  it("plain role presets store no custom preset and set the role", async () => {
    const db = seed();
    await caller(m.access, db, "owner").updateMember({ organizationId: ORG, userId: "op", preset: "VIEWER" });
    const row = (db.tables.organization_members as any[]).find((r: any) => r.userId === "op");
    assert.equal(row.role, "VIEWER");
    assert.equal(row.accessPreset, null);
  });

  it("per-member grants and revokes apply on top of the preset", async () => {
    const db = seed();
    await caller(m.access, db, "owner").updateMember({
      organizationId: ORG,
      userId: "op",
      preset: "BATCH_OPERATOR",
      overrides: { grant: ["decisions.manage"], revoke: ["candidates.manage"] },
    });
    assert.equal(await m.perms.hasPermission(db, ORG, "op", "decisions.manage"), true);
    assert.equal(await m.perms.hasPermission(db, ORG, "op", "candidates.manage"), false);
  });

  it("owner edits a preset for the org; everyone on it follows", async () => {
    const db = seed();
    assert.equal(await m.perms.hasPermission(db, ORG, "member", "decisions.manage"), true);
    await caller(m.access, db, "owner").updatePreset({
      organizationId: ORG,
      preset: "MEMBER",
      permissions: ["interviews.view", "sessions.view", "batches.view"],
    });
    assert.equal(await m.perms.hasPermission(db, ORG, "member", "decisions.manage"), false);
    await forbidden(caller(m.session, db, "member").setMediaReview({ sessionId: SESSION, action: "approved" }));
    await caller(m.access, db, "owner").updatePreset({ organizationId: ORG, preset: "MEMBER", permissions: null });
    assert.equal(await m.perms.hasPermission(db, ORG, "member", "decisions.manage"), true);
  });

  it("admins cannot change access, and nobody can change the owner's", async () => {
    const db = seed();
    await forbidden(caller(m.access, db, "admin").updateMember({ organizationId: ORG, userId: "member", preset: "ADMIN" }));
    await forbidden(caller(m.access, db, "admin").updateMember({ organizationId: ORG, userId: "admin", preset: "ADMIN", overrides: { grant: ["billing.manage"], revoke: [] } }));
    await forbidden(caller(m.access, db, "admin").updatePreset({ organizationId: ORG, preset: "ADMIN", permissions: ["billing.manage"] }));
    await forbidden(caller(m.access, db, "owner").updateMember({ organizationId: ORG, userId: "owner", preset: "VIEWER" }));
    assert.equal(db.tables.organizations[0].rolePermissions.ADMIN, undefined);
    assert.equal((db.tables.organization_members as any[]).find((r: any) => r.userId === "owner").role, "OWNER");
  });

  it("a member given 'Manage members' cannot promote anyone above Member or change their own role", async () => {
    const db = seed({ permissionOverrides: { grant: ["members.manage"] } });
    await forbidden(caller(m.orgMember, db, "member").invite({ organizationId: ORG, email: "x@example.org", role: "ADMIN" }));
    await forbidden(caller(m.orgMember, db, "member").updateRole({ organizationId: ORG, userId: "member", role: "ADMIN" }));
    await forbidden(caller(m.orgMember, db, "member").updateRole({ organizationId: ORG, userId: "admin", role: "VIEWER" }));
    await forbidden(caller(m.orgMember, db, "member").remove({ organizationId: ORG, userId: "admin" }));
    await forbidden(caller(m.orgMember, db, "member").updateProjectRole({ organizationId: ORG, projectId: P, userId: "member", role: "ADMIN" }));
    assert.equal((db.tables.organization_members as any[]).find((r: any) => r.userId === "admin").role, "ADMIN");
    assert.equal((db.tables.organization_members as any[]).find((r: any) => r.userId === "member").role, "MEMBER");
    assert.equal((db.tables.project_members ?? []).length, 0);
  });

  it("access config lists members with effective permissions for the owner", async () => {
    const db = seed();
    const cfg = await caller(m.access, db, "owner").getConfig({ organizationId: ORG });
    assert.equal(cfg.migrationApplied, true);
    const op = cfg.members.find((x: any) => x.userId === "op");
    assert.equal(op.preset, "BATCH_OPERATOR");
    assert.ok(op.effective.includes("batches.manage"));
    assert.ok(!op.effective.includes("decisions.manage"));
    assert.equal(cfg.members.find((x: any) => x.userId === "owner").isOwner, true);
  });
});

describe("before migration 56 (no new columns)", () => {
  it("falls back to role presets", async () => {
    const db = seed();
    for (const r of db.tables.organization_members) {
      delete r.accessPreset;
      delete r.permissionOverrides;
    }
    delete db.tables.organizations[0].rolePermissions;
    assert.equal(await m.perms.hasPermission(db, ORG, "op", "decisions.manage"), true); // plain Member again
    assert.equal(await m.perms.hasPermission(db, ORG, "admin", "settings.manage"), true);
    assert.equal(await m.perms.hasPermission(db, ORG, "member", "settings.manage"), false);
    const cfg = await caller(m.access, db, "owner").getConfig({ organizationId: ORG });
    assert.equal(cfg.migrationApplied, false);
  });
});
