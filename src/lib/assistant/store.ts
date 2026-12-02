import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, type SqliteInputValue } from "node:sqlite";
import type {
  AiProviderId,
  AssistantAudience,
  AssistantAuditEntry,
  AssistantMemoryItem,
  AssistantMessage,
  AssistantThread,
  DocCitation,
  MemoryScope,
  PendingActionCard,
} from "./types";

export interface KbDocInput {
  id: string;
  scope: "global" | "org";
  audience: "org" | "admin" | "both";
  organizationId?: string | null;
  projectId?: string | null;
  source: DocCitation["source"];
  title: string;
  url: string;
  content: string;
  contentHash: string;
}

export type ClaimResult =
  | { ok: true; action: PendingActionCard }
  | { ok: false; reason: "not_found" | "forbidden" | "expired" | "already_resolved"; action?: PendingActionCard };

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS assistant_threads (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  orgId TEXT,
  audience TEXT NOT NULL,
  title TEXT NOT NULL,
  selectedProvider TEXT,
  selectedModel TEXT,
  rollingSummary TEXT,
  activeTokens INTEGER NOT NULL DEFAULT 0,
  compactedCount INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asst_threads_owner ON assistant_threads(userId, orgId, audience, updatedAt DESC);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id TEXT PRIMARY KEY,
  threadId TEXT NOT NULL REFERENCES assistant_threads(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  attachmentsJson TEXT,
  citationsJson TEXT,
  stepsJson TEXT,
  toolCallsJson TEXT,
  pendingActionJson TEXT,
  traceId TEXT,
  traceUrl TEXT,
  modelUsed TEXT,
  tokens INTEGER NOT NULL DEFAULT 0,
  isCompacted INTEGER NOT NULL DEFAULT 0,
  feedbackRating INTEGER,
  feedbackReason TEXT,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asst_msgs_thread ON assistant_messages(threadId, createdAt ASC);

CREATE TABLE IF NOT EXISTS assistant_memories (
  id TEXT PRIMARY KEY,
  orgId TEXT,
  userId TEXT NOT NULL,
  scope TEXT NOT NULL,
  category TEXT NOT NULL,
  fact TEXT NOT NULL,
  normalizedFact TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asst_mem_lookup ON assistant_memories(orgId, userId, pinned DESC, updatedAt DESC);

CREATE TABLE IF NOT EXISTS assistant_pending_actions (
  actionId TEXT PRIMARY KEY,
  threadId TEXT NOT NULL REFERENCES assistant_threads(id) ON DELETE CASCADE,
  userId TEXT NOT NULL,
  orgId TEXT,
  audience TEXT NOT NULL,
  toolName TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  severity TEXT NOT NULL,
  argsJson TEXT NOT NULL,
  previewJson TEXT NOT NULL,
  status TEXT NOT NULL,
  resultJson TEXT,
  error TEXT,
  expiresAt TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  executedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_asst_actions_thread ON assistant_pending_actions(threadId, createdAt DESC);

CREATE TABLE IF NOT EXISTS assistant_tool_audit (
  id TEXT PRIMARY KEY,
  threadId TEXT NOT NULL,
  userId TEXT NOT NULL,
  orgId TEXT,
  audience TEXT NOT NULL,
  toolName TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  latencyMs INTEGER NOT NULL DEFAULT 0,
  argsRedactedJson TEXT,
  resultSummary TEXT,
  traceId TEXT,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asst_audit_org ON assistant_tool_audit(orgId, createdAt DESC);

CREATE TABLE IF NOT EXISTS assistant_kb_docs (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  audience TEXT NOT NULL,
  organizationId TEXT,
  projectId TEXT,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  content TEXT NOT NULL,
  contentHash TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS assistant_kb_fts USING fts5(id UNINDEXED, title, content);
`;

function parseJson<T>(raw: unknown): T | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function normalizeFactKey(fact: string): string {
  return fact.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

/** Build a safe FTS5 MATCH query from arbitrary user text (prevents syntax crashes). */
export function buildSafeFtsQuery(raw: string): string | null {
  const tokens = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && w !== "and" && w !== "or" && w !== "not" && w !== "near")
    .slice(0, 10);
  if (!tokens.length) return null;
  return tokens.map((t) => `"${t}"*`).join(" OR ");
}

function makeSnippet(content: string, query: string): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= 240) return clean;
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  const lower = clean.toLowerCase();
  const hit = words.map((w) => lower.indexOf(w)).find((idx) => idx >= 0) ?? 0;
  const start = Math.max(0, hit - 70);
  const slice = clean.slice(start, start + 240).trim();
  return `${start > 0 ? "..." : ""}${slice}${start + 240 < clean.length ? "..." : ""}`;
}

export class AssistantStore {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA_SQL);
  }

  close(): void {
    this.db.close();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const out = fn();
      this.db.exec("COMMIT;");
      return out;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // already rolled back
      }
      throw err;
    }
  }

  private rowToThread(r: Record<string, unknown>): AssistantThread {
    return {
      id: String(r.id),
      userId: String(r.userId),
      orgId: r.orgId ? String(r.orgId) : null,
      audience: r.audience === "admin" ? "admin" : "org",
      title: String(r.title),
      selectedProvider: (r.selectedProvider as AiProviderId | null) ?? null,
      selectedModel: r.selectedModel ? String(r.selectedModel) : null,
      rollingSummary: r.rollingSummary ? String(r.rollingSummary) : null,
      activeTokens: Number(r.activeTokens ?? 0),
      compactedCount: Number(r.compactedCount ?? 0),
      createdAt: String(r.createdAt),
      updatedAt: String(r.updatedAt),
    };
  }

  private rowToMessage(r: Record<string, unknown>): AssistantMessage {
    return {
      id: String(r.id),
      threadId: String(r.threadId),
      role: r.role === "user" ? "user" : "assistant",
      content: String(r.content),
      attachments: parseJson(r.attachmentsJson),
      citations: parseJson(r.citationsJson),
      steps: parseJson(r.stepsJson),
      toolCalls: parseJson(r.toolCallsJson),
      pendingAction: parseJson<PendingActionCard>(r.pendingActionJson) ?? null,
      traceId: r.traceId ? String(r.traceId) : null,
      traceUrl: r.traceUrl ? String(r.traceUrl) : null,
      modelUsed: r.modelUsed ? String(r.modelUsed) : null,
      tokens: Number(r.tokens ?? 0),
      isCompacted: Boolean(r.isCompacted),
      feedbackRating: r.feedbackRating === 1 ? 1 : r.feedbackRating === -1 ? -1 : null,
      feedbackReason: r.feedbackReason ? String(r.feedbackReason) : null,
      createdAt: String(r.createdAt),
    };
  }

  private rowToPendingAction(r: Record<string, unknown>): PendingActionCard {
    return {
      actionId: String(r.actionId),
      threadId: String(r.threadId),
      toolName: String(r.toolName),
      title: String(r.title),
      summary: String(r.summary),
      severity: r.severity === "destructive" ? "destructive" : "write",
      args: parseJson<Record<string, unknown>>(r.argsJson) ?? {},
      previewItems: parseJson<string[]>(r.previewJson) ?? [],
      status: r.status as PendingActionCard["status"],
      expiresAt: String(r.expiresAt),
      result: parseJson<Record<string, unknown>>(r.resultJson),
      error: r.error ? String(r.error) : undefined,
    };
  }

  createThread(input: {
    userId: string;
    orgId: string | null;
    audience: AssistantAudience;
    title?: string;
    selectedProvider?: AiProviderId | null;
    selectedModel?: string | null;
  }): AssistantThread {
    const id = randomUUID();
    const now = new Date().toISOString();
    const title = (input.title || "New conversation").slice(0, 120);
    this.db
      .prepare(
        `INSERT INTO assistant_threads (id, userId, orgId, audience, title, selectedProvider, selectedModel, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.userId, input.orgId, input.audience, title, input.selectedProvider ?? null, input.selectedModel ?? null, now, now);
    return this.getThread(id, input.userId, input.orgId, input.audience)!;
  }

  getThread(threadId: string, userId: string, orgId: string | null, audience: AssistantAudience): AssistantThread | null {
    const row = this.db
      .prepare(
        `SELECT * FROM assistant_threads WHERE id = ? AND userId = ? AND audience = ? AND (orgId IS ? OR orgId = ?)`,
      )
      .get(threadId, userId, audience, orgId, orgId);
    return row ? this.rowToThread(row) : null;
  }

  listThreads(userId: string, orgId: string | null, audience: AssistantAudience, limit = 30): AssistantThread[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM assistant_threads WHERE userId = ? AND audience = ? AND (orgId IS ? OR orgId = ?) ORDER BY updatedAt DESC LIMIT ?`,
      )
      .all(userId, audience, orgId, orgId, Math.min(100, Math.max(1, limit)));
    return rows.map((r) => this.rowToThread(r));
  }

  updateThreadTitle(threadId: string, userId: string, title: string): void {
    this.db
      .prepare(`UPDATE assistant_threads SET title = ?, updatedAt = ? WHERE id = ? AND userId = ?`)
      .run(title.trim().slice(0, 120) || "Conversation", new Date().toISOString(), threadId, userId);
  }

  updateThreadModel(threadId: string, userId: string, provider: AiProviderId | null, model: string | null): void {
    this.db
      .prepare(`UPDATE assistant_threads SET selectedProvider = ?, selectedModel = ?, updatedAt = ? WHERE id = ? AND userId = ?`)
      .run(provider, model, new Date().toISOString(), threadId, userId);
  }

  deleteThread(threadId: string, userId: string): boolean {
    const res = this.db.prepare(`DELETE FROM assistant_threads WHERE id = ? AND userId = ?`).run(threadId, userId);
    return Number(res.changes) > 0;
  }

  appendMessage(
    threadId: string,
    input: {
      id?: string;
      role: "user" | "assistant";
      content: string;
      attachments?: AssistantMessage["attachments"];
      citations?: AssistantMessage["citations"];
      steps?: AssistantMessage["steps"];
      toolCalls?: AssistantMessage["toolCalls"];
      pendingAction?: PendingActionCard | null;
      traceId?: string | null;
      traceUrl?: string | null;
      modelUsed?: string | null;
      tokens?: number;
    },
  ): AssistantMessage {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const tokens = Math.max(0, Math.round(input.tokens ?? Math.ceil(input.content.length / 4)));
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO assistant_messages
           (id, threadId, role, content, attachmentsJson, citationsJson, stepsJson, toolCallsJson, pendingActionJson, traceId, traceUrl, modelUsed, tokens, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          threadId,
          input.role,
          input.content,
          input.attachments?.length ? JSON.stringify(input.attachments) : null,
          input.citations?.length ? JSON.stringify(input.citations) : null,
          input.steps?.length ? JSON.stringify(input.steps) : null,
          input.toolCalls?.length ? JSON.stringify(input.toolCalls) : null,
          input.pendingAction ? JSON.stringify(input.pendingAction) : null,
          input.traceId ?? null,
          input.traceUrl ?? null,
          input.modelUsed ?? null,
          tokens,
          now,
        );
      this.db
        .prepare(`UPDATE assistant_threads SET activeTokens = activeTokens + ?, updatedAt = ? WHERE id = ?`)
        .run(tokens, now, threadId);
    });
    const row = this.db.prepare(`SELECT * FROM assistant_messages WHERE id = ?`).get(id)!;
    return this.rowToMessage(row);
  }

  updateMessagePendingAction(threadId: string, actionId: string, action: PendingActionCard): void {
    const rows = this.db
      .prepare(`SELECT id, pendingActionJson FROM assistant_messages WHERE threadId = ? AND pendingActionJson IS NOT NULL`)
      .all(threadId);
    for (const r of rows) {
      const parsed = parseJson<PendingActionCard>(r.pendingActionJson);
      if (parsed?.actionId === actionId) {
        this.db
          .prepare(`UPDATE assistant_messages SET pendingActionJson = ? WHERE id = ?`)
          .run(JSON.stringify(action), String(r.id));
      }
    }
  }

  listMessages(threadId: string, opts?: { includeCompacted?: boolean; limit?: number }): AssistantMessage[] {
    const includeCompacted = opts?.includeCompacted ?? true;
    const limit = Math.min(500, Math.max(1, opts?.limit ?? 200));
    const rows = includeCompacted
      ? this.db.prepare(`SELECT * FROM assistant_messages WHERE threadId = ? ORDER BY createdAt ASC LIMIT ?`).all(threadId, limit)
      : this.db
          .prepare(`SELECT * FROM assistant_messages WHERE threadId = ? AND isCompacted = 0 ORDER BY createdAt ASC LIMIT ?`)
          .all(threadId, limit);
    return rows.map((r) => this.rowToMessage(r));
  }

  compactMessages(threadId: string, compactedIds: string[], rollingSummary: string, newActiveTokens: number): void {
    if (!compactedIds.length) return;
    const now = new Date().toISOString();
    this.tx(() => {
      const placeholders = compactedIds.map(() => "?").join(",");
      this.db
        .prepare(`UPDATE assistant_messages SET isCompacted = 1 WHERE threadId = ? AND id IN (${placeholders})`)
        .run(threadId, ...compactedIds);
      this.db
        .prepare(
          `UPDATE assistant_threads
           SET rollingSummary = ?, activeTokens = ?, compactedCount = compactedCount + ?, updatedAt = ?
           WHERE id = ?`,
        )
        .run(rollingSummary, Math.max(0, Math.round(newActiveTokens)), compactedIds.length, now, threadId);
    });
  }

  resetThreadContext(threadId: string, userId: string): boolean {
    const owned = this.db.prepare(`SELECT id FROM assistant_threads WHERE id = ? AND userId = ?`).get(threadId, userId);
    if (!owned) return false;
    const now = new Date().toISOString();
    this.tx(() => {
      this.db.prepare(`UPDATE assistant_messages SET isCompacted = 1 WHERE threadId = ?`).run(threadId);
      this.db
        .prepare(`UPDATE assistant_threads SET rollingSummary = NULL, activeTokens = 0, updatedAt = ? WHERE id = ?`)
        .run(now, threadId);
    });
    return true;
  }

  setMessageFeedback(threadId: string, messageId: string, rating: 1 | -1, reason?: string | null): boolean {
    const res = this.db
      .prepare(`UPDATE assistant_messages SET feedbackRating = ?, feedbackReason = ? WHERE id = ? AND threadId = ?`)
      .run(rating, reason?.trim().slice(0, 500) || null, messageId, threadId);
    return Number(res.changes) > 0;
  }

  saveMemory(input: {
    orgId: string | null;
    userId: string;
    scope: MemoryScope;
    category: string;
    fact: string;
    pinned?: boolean;
  }): AssistantMemoryItem {
    const cleanFact = input.fact.trim().slice(0, 400);
    const norm = normalizeFactKey(cleanFact);
    const now = new Date().toISOString();
    const existing = this.db
      .prepare(
        `SELECT * FROM assistant_memories
         WHERE normalizedFact = ? AND scope = ? AND userId = ? AND (orgId IS ? OR orgId = ?) LIMIT 1`,
      )
      .get(norm, input.scope, input.userId, input.orgId, input.orgId);

    if (existing) {
      this.db
        .prepare(`UPDATE assistant_memories SET fact = ?, category = ?, pinned = ?, updatedAt = ? WHERE id = ?`)
        .run(cleanFact, input.category, input.pinned ? 1 : 0, now, String(existing.id));
      const updated = this.db.prepare(`SELECT * FROM assistant_memories WHERE id = ?`).get(String(existing.id))!;
      return this.rowToMemory(updated);
    }

    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO assistant_memories (id, orgId, userId, scope, category, fact, normalizedFact, pinned, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.orgId, input.userId, input.scope, input.category, cleanFact, norm, input.pinned ? 1 : 0, now, now);
    const inserted = this.db.prepare(`SELECT * FROM assistant_memories WHERE id = ?`).get(id)!;
    return this.rowToMemory(inserted);
  }

  private rowToMemory(r: Record<string, unknown>): AssistantMemoryItem {
    return {
      id: String(r.id),
      orgId: r.orgId ? String(r.orgId) : null,
      userId: String(r.userId),
      scope: r.scope === "org" ? "org" : "user",
      category: String(r.category),
      fact: String(r.fact),
      pinned: Boolean(r.pinned),
      createdAt: String(r.createdAt),
      updatedAt: String(r.updatedAt),
    };
  }

  listMemories(input: { orgId: string | null; userId: string; limit?: number }): AssistantMemoryItem[] {
    const limit = Math.min(50, Math.max(1, input.limit ?? 25));
    const rows = this.db
      .prepare(
        `SELECT * FROM assistant_memories
         WHERE (scope = 'user' AND userId = ?) OR (scope = 'org' AND orgId IS ? AND orgId IS NOT NULL)
         ORDER BY pinned DESC, updatedAt DESC LIMIT ?`,
      )
      .all(input.userId, input.orgId, limit);
    return rows.map((r) => this.rowToMemory(r));
  }

  deleteMemory(id: string, ctx: { orgId: string | null; userId: string }): boolean {
    const res = this.db
      .prepare(
        `DELETE FROM assistant_memories
         WHERE id = ? AND ((scope = 'user' AND userId = ?) OR (scope = 'org' AND orgId IS ? AND orgId IS NOT NULL))`,
      )
      .run(id, ctx.userId, ctx.orgId);
    return Number(res.changes) > 0;
  }

  createPendingAction(input: {
    threadId: string;
    userId: string;
    orgId: string | null;
    audience: AssistantAudience;
    toolName: string;
    title: string;
    summary: string;
    severity: "write" | "destructive";
    args: Record<string, unknown>;
    previewItems: string[];
    ttlMs?: number;
  }): PendingActionCard {
    const actionId = randomUUID();
    const now = Date.now();
    const ttl = input.ttlMs ?? 10 * 60_000;
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + ttl).toISOString();
    this.db
      .prepare(
        `INSERT INTO assistant_pending_actions
         (actionId, threadId, userId, orgId, audience, toolName, title, summary, severity, argsJson, previewJson, status, expiresAt, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        actionId,
        input.threadId,
        input.userId,
        input.orgId,
        input.audience,
        input.toolName,
        input.title,
        input.summary,
        input.severity,
        JSON.stringify(input.args),
        JSON.stringify(input.previewItems),
        expiresAt,
        createdAt,
      );
    return this.getPendingAction(actionId)!;
  }

  getPendingAction(actionId: string): PendingActionCard | null {
    const row = this.db.prepare(`SELECT * FROM assistant_pending_actions WHERE actionId = ?`).get(actionId);
    return row ? this.rowToPendingAction(row) : null;
  }

  claimPendingAction(actionId: string, userId: string, orgId: string | null, audience: AssistantAudience): ClaimResult {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT * FROM assistant_pending_actions WHERE actionId = ?`).get(actionId);
      if (!row) return { ok: false, reason: "not_found" };
      const action = this.rowToPendingAction(row);
      const ownerMatch =
        String(row.userId) === userId &&
        String(row.audience) === audience &&
        ((row.orgId == null && orgId == null) || String(row.orgId) === orgId);
      if (!ownerMatch) return { ok: false, reason: "forbidden" };
      if (action.status !== "pending") return { ok: false, reason: "already_resolved", action };
      if (Date.parse(action.expiresAt) <= Date.now()) {
        this.db.prepare(`UPDATE assistant_pending_actions SET status = 'expired' WHERE actionId = ?`).run(actionId);
        return { ok: false, reason: "expired", action: { ...action, status: "expired" } };
      }
      const res = this.db
        .prepare(`UPDATE assistant_pending_actions SET status = 'approved' WHERE actionId = ? AND status = 'pending'`)
        .run(actionId);
      if (Number(res.changes) !== 1) return { ok: false, reason: "already_resolved", action };
      return { ok: true, action: { ...action, status: "approved" } };
    });
  }

  finishPendingAction(
    actionId: string,
    status: "executed" | "failed" | "cancelled",
    payload?: { result?: Record<string, unknown>; error?: string },
  ): PendingActionCard | null {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE assistant_pending_actions SET status = ?, resultJson = ?, error = ?, executedAt = ? WHERE actionId = ?`,
      )
      .run(
        status,
        payload?.result ? JSON.stringify(payload.result) : null,
        payload?.error ?? null,
        now,
        actionId,
      );
    return this.getPendingAction(actionId);
  }

  recordToolAudit(entry: Omit<AssistantAuditEntry, "id" | "createdAt"> & { argsRedactedJson?: string }): void {
    this.db
      .prepare(
        `INSERT INTO assistant_tool_audit
         (id, threadId, userId, orgId, audience, toolName, mode, status, latencyMs, argsRedactedJson, resultSummary, traceId, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        entry.threadId,
        entry.userId,
        entry.orgId,
        entry.audience,
        entry.toolName,
        entry.mode,
        entry.status,
        Math.max(0, Math.round(entry.latencyMs)),
        entry.argsRedactedJson ?? null,
        entry.resultSummary ?? null,
        entry.traceId ?? null,
        new Date().toISOString(),
      );
  }

  listToolAudits(orgId: string | null, limit = 50): AssistantAuditEntry[] {
    const rows = orgId
      ? this.db
          .prepare(`SELECT * FROM assistant_tool_audit WHERE orgId = ? ORDER BY createdAt DESC LIMIT ?`)
          .all(orgId, limit)
      : this.db.prepare(`SELECT * FROM assistant_tool_audit ORDER BY createdAt DESC LIMIT ?`).all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      threadId: String(r.threadId),
      userId: String(r.userId),
      orgId: r.orgId ? String(r.orgId) : null,
      audience: r.audience === "admin" ? "admin" : "org",
      toolName: String(r.toolName),
      mode: (r.mode as AssistantAuditEntry["mode"]) ?? "read",
      status: (r.status as AssistantAuditEntry["status"]) ?? "ok",
      latencyMs: Number(r.latencyMs ?? 0),
      resultSummary: r.resultSummary ? String(r.resultSummary) : null,
      traceId: r.traceId ? String(r.traceId) : null,
      createdAt: String(r.createdAt),
    }));
  }

  upsertKbDocs(docs: KbDocInput[]): number {
    if (!docs.length) return 0;
    let updated = 0;
    const now = new Date().toISOString();
    this.tx(() => {
      const checkHash = this.db.prepare(`SELECT contentHash FROM assistant_kb_docs WHERE id = ?`);
      const upsertDoc = this.db.prepare(
        `INSERT INTO assistant_kb_docs (id, scope, audience, organizationId, projectId, source, title, url, content, contentHash, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           scope = excluded.scope,
           audience = excluded.audience,
           organizationId = excluded.organizationId,
           projectId = excluded.projectId,
           source = excluded.source,
           title = excluded.title,
           url = excluded.url,
           content = excluded.content,
           contentHash = excluded.contentHash,
           updatedAt = excluded.updatedAt`,
      );
      const delFts = this.db.prepare(`DELETE FROM assistant_kb_fts WHERE id = ?`);
      const insFts = this.db.prepare(`INSERT INTO assistant_kb_fts (id, title, content) VALUES (?, ?, ?)`);

      for (const d of docs) {
        const existing = checkHash.get(d.id);
        if (existing && String(existing.contentHash) === d.contentHash) continue;
        upsertDoc.run(
          d.id,
          d.scope,
          d.audience,
          d.organizationId ?? null,
          d.projectId ?? null,
          d.source,
          d.title,
          d.url,
          d.content,
          d.contentHash,
          now,
        );
        delFts.run(d.id);
        insFts.run(d.id, d.title, d.content);
        updated++;
      }
    });
    return updated;
  }

  searchKbFts(
    query: string,
    filter: { audience: AssistantAudience; organizationId?: string | null; projectIds?: string[]; limit?: number },
  ): Array<DocCitation & { score: number }> {
    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) return [];
    const limit = Math.min(20, Math.max(1, filter.limit ?? 8));
    const params: SqliteInputValue[] = [ftsQuery];
    const clauses: string[] = [];

    if (filter.audience === "admin") {
      clauses.push(`(d.scope = 'global' OR d.organizationId IS ?)`);
      params.push(filter.organizationId ?? null);
    } else {
      clauses.push(`d.audience IN ('org', 'both')`);
      if (filter.organizationId) {
        const projIds = filter.projectIds ?? [];
        if (projIds.length > 0) {
          const ph = projIds.map(() => "?").join(",");
          clauses.push(
            `(d.scope = 'global' OR (d.scope = 'org' AND d.organizationId = ? AND (d.projectId IS NULL OR d.projectId IN (${ph}))))`,
          );
          params.push(filter.organizationId, ...projIds);
        } else {
          clauses.push(`(d.scope = 'global' OR (d.scope = 'org' AND d.organizationId = ? AND d.projectId IS NULL))`);
          params.push(filter.organizationId);
        }
      } else {
        clauses.push(`d.scope = 'global'`);
      }
    }

    params.push(limit);
    const sql = `
      SELECT d.id, d.title, d.url, d.source, d.content, bm25(assistant_kb_fts) AS rank
      FROM assistant_kb_fts
      JOIN assistant_kb_docs d ON d.id = assistant_kb_fts.id
      WHERE assistant_kb_fts MATCH ? AND ${clauses.join(" AND ")}
      ORDER BY rank ASC
      LIMIT ?`;
    const rows = this.db.prepare(sql).all(...params);
    return rows.map((r, i) => ({
      id: String(r.id),
      title: String(r.title),
      url: String(r.url),
      source: r.source as DocCitation["source"],
      snippet: makeSnippet(String(r.content), query),
      score: Math.max(0.01, 1 / (i + 1)),
    }));
  }
}

const g = globalThis as typeof globalThis & { __resiliencesoftInterviewAiAssistantStore?: AssistantStore };

export function getAssistantStore(): AssistantStore {
  if (!g.__resiliencesoftInterviewAiAssistantStore) {
    const dbPath = process.env.ASSISTANT_DB_PATH?.trim() || path.join(os.tmpdir(), "resiliencesoft-interview-ai-assistant.db");
    g.__resiliencesoftInterviewAiAssistantStore = new AssistantStore(dbPath);
  }
  return g.__resiliencesoftInterviewAiAssistantStore;
}
