/* eslint-disable @typescript-eslint/no-explicit-any */
/** Duplicate candidate / CV detection before saving. */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import {
  duplicateMessage,
  duplicatesWithinUpload,
  matchDuplicate,
  normalizeCandidateEmail,
  normalizeCandidatePhone,
} from "../src/lib/candidate-duplicates";
import { ctxFor, memDb } from "./sec-w6-db";

describe("normalisation and matching", () => {
  it("normalises email and phone", () => {
    assert.equal(normalizeCandidateEmail("  Dewashish.H@Example.COM "), "dewashish.h@example.com");
    assert.equal(normalizeCandidateEmail("not-an-email"), null);
    assert.equal(normalizeCandidatePhone("+91 98765-43210"), "9876543210");
    assert.equal(normalizeCandidatePhone("098765 43210"), "9876543210");
    assert.equal(normalizeCandidatePhone("123"), null);
  });

  it("matches by email first, then phone, and prefers the same list", () => {
    const existing = [
      { id: "a", name: "Dewashish Hatekar", email: "dh@example.com", phone: null, interviewId: "iv1", interviewTitle: "Java Dev", session: { status: "COMPLETED", completedAt: "2026-11-12T10:00:00Z", mediaReviewStatus: "approved" } },
      { id: "b", name: "Other", email: null, phone: "+91 90000 11111", interviewId: "iv2", batchId: "b2" },
    ];
    const m = matchDuplicate({ email: "DH@example.com " }, existing, { interviewId: "iv9" });
    assert.equal(m?.candidateId, "a");
    assert.equal(m?.matchedOn, "email");
    assert.equal(m?.decision, "R1 Approved");
    assert.equal(m?.sameList, false);
    assert.match(duplicateMessage(m!), /Duplicate: Dewashish Hatekar \(dh@example.com\) already completed the interview — interview "Java Dev" on 12\/11\/2026 — R1 Approved/);
    const p = matchDuplicate({ phone: "9000011111" }, existing, { batchId: "b2" });
    assert.equal(p?.candidateId, "b");
    assert.equal(p?.matchedOn, "phone");
    assert.equal(p?.sameList, true);
    assert.match(duplicateMessage(p!), /already invited \(not started\).*already in this list/);
    assert.equal(matchDuplicate({ email: "new@example.com", phone: "+1 555 000 1234" }, existing), null);
  });

  it("flags repeats inside one upload", () => {
    const dup = duplicatesWithinUpload([
      { email: "a@x.com" },
      { email: "b@x.com", phone: "9876543210" },
      { email: "A@X.com" },
      { phone: "+91 98765 43210" },
      { email: "c@x.com" },
    ]);
    assert.deepEqual([...dup.entries()], [[2, 0], [3, 1]]);
  });
});

const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER_ORG = "00000000-0000-4000-8000-000000000002";
const P = "00000000-0000-4000-8000-000000000011";
const IV = "00000000-0000-4000-8000-000000000021";
const BATCH = "00000000-0000-4000-8000-000000000031";

function seed() {
  const db = memDb({
    organizations: [{ id: ORG, status: "ACTIVE", ownerId: "owner", rolePermissions: {} }],
    organization_members: [
      { organizationId: ORG, userId: "owner", role: "OWNER", permissionOverrides: {} },
      { organizationId: ORG, userId: "op", role: "MEMBER", accessPreset: "BATCH_OPERATOR", permissionOverrides: {} },
    ],
    projects: [{ id: P, organizationId: ORG, name: "P" }],
    project_members: [],
    interviews: [{ id: IV, projectId: P, userId: "owner", title: "Java Dev", project: { id: P, organizationId: ORG } }],
    interview_batches: [{ id: BATCH, projectId: P, name: "B", settings: {}, project: { organizationId: ORG } }],
    candidates: [
      {
        id: "c1",
        name: "Dewashish Hatekar",
        email: "dh@example.com",
        phone: "+91 98765 43210",
        interviewId: IV,
        batchId: BATCH,
        decisionStatus: "approved",
        createdAt: "2026-11-10T00:00:00Z",
        session: { status: "COMPLETED", completedAt: "2026-11-12T10:00:00Z", mediaReviewStatus: "approved" },
        interview: { id: IV, title: "Java Dev", project: { organizationId: ORG } },
      },
      {
        id: "c2",
        name: "Elsewhere",
        email: "other@example.com",
        phone: null,
        interviewId: "iv-x",
        interview: { id: "iv-x", title: "X", project: { organizationId: OTHER_ORG } },
      },
    ],
  });
  const from = db.from.bind(db);
  db.from = (table: string) => {
    const b = from(table);
    for (const f of ["is", "or", "not", "ilike", "like"]) b[f] ??= () => b;
    return b;
  };
  return db;
}

let m: Record<string, any>;
before(async () => {
  m = {
    dup: await import("../src/server/candidate-duplicates"),
    candidate: (await import("../src/server/routers/candidate")).candidateRouter,
    batch: (await import("../src/server/routers/batch")).batchRouter,
  };
});
const caller = (router: any, db: any, user: string) => router.createCaller(ctxFor(db, user));

describe("server checks before saving", () => {
  it("finds org duplicates only (not other orgs)", async () => {
    const db = seed();
    const res = await m.dup.findCandidateDuplicates(db, ORG, [{ email: "DH@example.com" }, { email: "other@example.com" }, { phone: "9876543210" }], { batchId: BATCH });
    assert.equal(res[0]?.candidateId, "c1");
    assert.equal(res[1], null);
    assert.equal(res[2]?.matchedOn, "phone");
    assert.equal(res[2]?.sameList, true);
  });

  it("single add refuses a duplicate with CONFLICT and a readable message", async () => {
    const db = seed();
    await assert.rejects(
      caller(m.candidate, db, "op").create({ interviewId: IV, name: "Dewashish", email: "dh@example.com" }),
      (err: any) => {
        assert.equal(err.code, "CONFLICT");
        assert.match(err.message, /Duplicate: Dewashish Hatekar \(dh@example.com\) already completed the interview/);
        return true;
      },
    );
    assert.equal(db.tables.candidates.length, 2);
  });

  it("batch CV generation is refused before any AI work", async () => {
    const db = seed();
    await assert.rejects(
      caller(m.batch, db, "op").generateCandidate({
        batchId: BATCH,
        fileName: "cv.pdf",
        extractionMethod: "pdf",
        resumeMarkdown: "x",
        profile: { name: null, email: null, phone: null, location: null, headline: null, totalExperienceYears: null, techStack: [], experience: [], projects: [], education: [], summary: null },
        reviewFlags: [],
        contact: { name: "Dewashish Hatekar", email: null, phone: "+919876543210" },
      }),
      (err: any) => {
        assert.equal(err.code, "CONFLICT", err.message);
        return true;
      },
    );
  });

  it("bulk import skips duplicates (DB and within the file) and reports them", async () => {
    const db = seed();
    const res = await caller(m.candidate, db, "op").bulkCreate({
      interviewId: IV,
      candidates: [
        { name: "Dewashish", email: "dh@example.com" },
        { name: "Phone twin", phone: "98765 43210" },
      ],
    });
    assert.equal(res.created, 0);
    assert.equal(res.duplicates.length, 2);
    assert.match(res.duplicates[0].message, /Dewashish Hatekar/);
    assert.equal(db.tables.candidates.length, 2);
  });

  it("checkDuplicates flags rows for the add screens", async () => {
    const db = seed();
    const res = await caller(m.candidate, db, "op").checkDuplicates({
      batchId: BATCH,
      contacts: [{ email: "dh@example.com" }, { email: "new@example.com" }, { email: "NEW@example.com" }],
    });
    assert.deepEqual(res.map((r: any) => r.duplicate), [true, false, true]);
    assert.match(res[2].message, /row 2/);
  });

  it("only Owner/Admin may override", () => {
    assert.equal(m.dup.canOverrideDuplicates("OWNER"), true);
    assert.equal(m.dup.canOverrideDuplicates("ADMIN"), true);
    assert.equal(m.dup.canOverrideDuplicates("MEMBER"), false);
  });
});
