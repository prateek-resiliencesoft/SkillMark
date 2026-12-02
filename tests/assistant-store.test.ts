import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AssistantStore } from "@/lib/assistant/store";

describe("AssistantStore (SQLite WAL + FTS5)", () => {
  it("isolates threads by userId, orgId, and audience", () => {
    const store = new AssistantStore(":memory:");
    try {
      const t = store.createThread({ userId: "u1", orgId: "org1", audience: "org", title: "Hiring setup" });
      assert.equal(store.getThread(t.id, "u1", "org1", "org")?.id, t.id);
      assert.equal(store.getThread(t.id, "u2", "org1", "org"), null);
      assert.equal(store.getThread(t.id, "u1", "org2", "org"), null);
      assert.equal(store.getThread(t.id, "u1", "org1", "admin"), null);

      store.updateThreadModel(t.id, "u1", "groq", "llama-3.3-70b-versatile");
      const reloaded = store.getThread(t.id, "u1", "org1", "org");
      assert.equal(reloaded?.selectedProvider, "groq");
      assert.equal(reloaded?.selectedModel, "llama-3.3-70b-versatile");
    } finally {
      store.close();
    }
  });

  it("compacts old messages into rollingSummary while keeping full UI history", () => {
    const store = new AssistantStore(":memory:");
    try {
      const t = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      const m1 = store.appendMessage(t.id, { role: "user", content: "Create an interview for Flutter", tokens: 100 });
      const m2 = store.appendMessage(t.id, { role: "assistant", content: "Done, id int-123.", tokens: 120 });
      const m3 = store.appendMessage(t.id, { role: "user", content: "Now add 2 questions", tokens: 90 });

      store.compactMessages(t.id, [m1.id, m2.id], "User created Flutter interview int-123.", 90);

      const active = store.listMessages(t.id, { includeCompacted: false });
      assert.deepEqual(active.map((m) => m.id), [m3.id]);

      const all = store.listMessages(t.id, { includeCompacted: true });
      assert.equal(all.length, 3);
      assert.equal(all[0].isCompacted, true);

      const tAfter = store.getThread(t.id, "u1", "org1", "org")!;
      assert.equal(tAfter.rollingSummary, "User created Flutter interview int-123.");
      assert.equal(tAfter.activeTokens, 90);
      assert.equal(tAfter.compactedCount, 2);
    } finally {
      store.close();
    }
  });

  it("enforces single-use atomic claim and expiry on confirmation actions", () => {
    const store = new AssistantStore(":memory:");
    try {
      const t = store.createThread({ userId: "u1", orgId: "org1", audience: "org" });
      const action = store.createPendingAction({
        threadId: t.id,
        userId: "u1",
        orgId: "org1",
        audience: "org",
        toolName: "create_batch",
        title: "Create batch Flutter Dec",
        summary: "Creates a new batch with 3 parsed candidates.",
        severity: "write",
        args: { name: "Flutter Dec" },
        previewItems: ["Priyanshu", "Asha", "Ravi"],
        ttlMs: 60_000,
      });

      // Wrong user/org rejected.
      assert.equal(store.claimPendingAction(action.actionId, "u2", "org1", "org").ok, false);
      assert.equal(store.claimPendingAction(action.actionId, "u1", "org2", "org").ok, false);

      // First claim succeeds; immediate replay fails.
      const first = store.claimPendingAction(action.actionId, "u1", "org1", "org");
      assert.equal(first.ok, true);
      const replay = store.claimPendingAction(action.actionId, "u1", "org1", "org");
      assert.equal(replay.ok, false);

      // Expired action cannot be claimed.
      const expired = store.createPendingAction({
        threadId: t.id,
        userId: "u1",
        orgId: "org1",
        audience: "org",
        toolName: "create_batch",
        title: "Expired",
        summary: "Expired test",
        severity: "write",
        args: {},
        previewItems: [],
        ttlMs: -1_000,
      });
      const expRes = store.claimPendingAction(expired.actionId, "u1", "org1", "org");
      assert.equal(expRes.ok, false);
      assert.equal(expRes.reason, "expired");
    } finally {
      store.close();
    }
  });

  it("saves org/user memories and performs safe punctuation-tolerant FTS5 search with audience isolation", () => {
    const store = new AssistantStore(":memory:");
    try {
      store.saveMemory({ orgId: "org1", userId: "u1", scope: "org", category: "preference", fact: "Prefers Hindi+English voice mode", pinned: true });
      store.saveMemory({ orgId: "org1", userId: "u1", scope: "org", category: "preference", fact: "Prefers Hindi+English voice mode", pinned: true });
      const mems = store.listMemories({ orgId: "org1", userId: "u1" });
      assert.equal(mems.length, 1);

      store.upsertKbDocs([
        {
          id: "doc:webhooks",
          scope: "global",
          audience: "both",
          source: "docs",
          title: "Inbound Webhooks & Signatures",
          url: "/docs/integrations/webhooks",
          content: "Use X-Webhook-Secret header or Bearer token. Handles 401/403 authentication errors cleanly.",
          contentHash: "h1",
        },
        {
          id: "admin:server-logs",
          scope: "global",
          audience: "admin",
          source: "runbook",
          title: "Admin Server Logs Runbook",
          url: "/admin/server-logs",
          content: "Internal Loki error inspection guide for platform admins only.",
          contentHash: "h2",
        },
        {
          id: "cv:org1:c1",
          scope: "org",
          audience: "org",
          organizationId: "org1",
          projectId: "proj1",
          source: "org_knowledge",
          title: "Priyanshu Ghosh CV",
          url: "/batches/b1",
          content: "MERN Stack Developer, React, Node.js, MongoDB Atlas, ChatNova project.",
          contentHash: "h3",
        },
        {
          id: "cv:org2:c2",
          scope: "org",
          audience: "org",
          organizationId: "org2",
          projectId: "proj2",
          source: "org_knowledge",
          title: "Other Org CV",
          url: "/batches/b2",
          content: "MERN Stack Developer secret candidate from org2.",
          contentHash: "h4",
        },
      ]);

      // Punctuation / operator query does not crash FTS5 and respects ACLs.
      const orgHits = store.searchKbFts("error: 401/403 OR MongoDB - MERN?", {
        audience: "org",
        organizationId: "org1",
        projectIds: ["proj1"],
        limit: 10,
      });
      assert.ok(orgHits.some((h) => h.id === "doc:webhooks"));
      assert.ok(orgHits.some((h) => h.id === "cv:org1:c1"));
      assert.equal(orgHits.some((h) => h.id === "admin:server-logs"), false);
      assert.equal(orgHits.some((h) => h.id === "cv:org2:c2"), false);

      const adminHits = store.searchKbFts("Loki error inspection", {
        audience: "admin",
        limit: 10,
      });
      assert.ok(adminHits.some((h) => h.id === "admin:server-logs"));
    } finally {
      store.close();
    }
  });
});
