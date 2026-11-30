/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MCP get_ai_usage / get_ai_key_tiers registration + happy path with fake PostgREST.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { FAKE_POSTGREST_URL, installFakePostgrest, type FakePostgrest } from "./sec-w4-fake-postgrest";

process.env.AUTH_SECRET = "mcp-ai-usage-test-secret-0123456789ab";
process.env.POSTGREST_URL = FAKE_POSTGREST_URL;

const ORG = "0a000000-0000-4000-8000-0000000000aa";
const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let keys: typeof import("@/lib/api-keys");
let auth: typeof import("@/lib/api-key-auth");
let mcp: typeof import("@/server/integrations/mcp-server");
let db: FakePostgrest;
let plainKey = "";

before(async () => {
  keys = await import("@/lib/api-keys");
  auth = await import("@/lib/api-key-auth");
  mcp = await import("@/server/integrations/mcp-server");
});

beforeEach(() => {
  db?.restore();
  const { key, hash, prefix } = keys.generateApiKey("live");
  plainKey = key;
  db = installFakePostgrest({
    "auth.users": [
      {
        id: ADMIN,
        email: "a@example.com",
        encrypted_password: "x",
        raw_user_meta_data: {},
        created_at: "2026-01-01T00:00:00Z",
        paused_at: null,
        deleted_at: null,
        token_version: 0,
      },
    ],
    "public.organizations": [{ id: ORG, status: "ACTIVE" }],
    "public.organization_members": [{ id: "m1", organizationId: ORG, userId: ADMIN, role: "ADMIN" }],
    "public.projects": [{ id: "p1", organizationId: ORG }],
    "public.project_members": [],
    "public.api_keys": [
      {
        id: "key-full",
        name: "full",
        keyHash: hash,
        keyPrefix: prefix,
        environment: "live",
        isActive: true,
        revokedAt: null,
        expiresAt: null,
        userId: ADMIN,
        organizationId: ORG,
        scopes: ["*"],
      },
    ],
    "public.api_usage_logs": [],
    "public.org_integrations": [
      {
        organizationId: ORG,
        // Plain empty providers object — no encrypted keys needed for tier list.
        aiProviders: {
          groq: { apiKeys: [], keyTiers: [] },
        },
      },
    ],
    "public.ai_runs": [
      {
        id: "run-1",
        organizationId: ORG,
        flow: "round1-summary",
        status: "done",
        tokens: 1000,
        steps: [
          {
            id: "a",
            node: "a",
            label: "a",
            status: "done",
            startedAt: 0,
            tokens: 1000,
            promptTokens: 700,
            completionTokens: 300,
            freePromptTokens: 700,
            freeCompletionTokens: 300,
            models: ["llama-3.3-70b-versatile"],
          },
        ],
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        error: null,
        subjectType: null,
        subjectId: null,
        traceId: null,
      },
    ],
    "public.ai_price_fx": [{ id: 1, usdInr: 100, asOf: "2026-11-01" }],
    "public.ai_model_catalog": [
      {
        provider: "groq",
        modelId: "llama-3.3-70b-versatile",
        qualityTier: 3,
        inputUsdPerMtok: 0.59,
        outputUsdPerMtok: 0.79,
      },
    ],
  });
});

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const a = await auth.validateApiKey(
    new Request("https://app.test/api/mcp", { headers: { authorization: `Bearer ${plainKey}` } }),
    null,
  );
  assert.ok(!(a instanceof Response));
  const server = mcp.buildMcpServer(a, new Request("https://app.test/api/mcp"));
  const tool = (server as any)._registeredTools[name];
  assert.ok(tool, `missing tool ${name}`);
  return (await tool.handler(args, {})) as { isError?: boolean; content: { text: string }[] };
}

describe("MCP AI usage tools", () => {
  it("registers get_ai_usage and get_ai_key_tiers", async () => {
    const a = await auth.validateApiKey(
      new Request("https://app.test/api/mcp", { headers: { authorization: `Bearer ${plainKey}` } }),
      null,
    );
    assert.ok(!(a instanceof Response));
    const server = mcp.buildMcpServer(a, new Request("https://app.test/api/mcp"));
    const tools = (server as any)._registeredTools as Record<string, unknown>;
    assert.ok(tools.get_ai_usage);
    assert.ok(tools.get_ai_key_tiers);
  });

  it("get_ai_key_tiers returns providers + freeOnlyProviders", async () => {
    const r = await callTool("get_ai_key_tiers", {});
    assert.notEqual(r.isError, true, r.content?.[0]?.text);
    const body = JSON.parse(r.content[0]!.text);
    const data = body.data ?? body;
    assert.equal(data.organizationId, ORG);
    assert.ok(data.providers);
    assert.ok(Array.isArray(data.freeOnlyProviders));
    assert.ok(data.providers.groq);
    assert.equal(data.providers.groq.keyCount, 0);
    // Never leak hints / raw base URLs / key material to the agent.
    assert.equal(data.providers.groq.apiKeyHints, undefined);
    assert.equal(data.providers.groq.apiKeyHint, undefined);
    assert.equal(data.providers.groq.baseUrl, undefined);
    assert.equal(typeof data.providers.groq.hasCustomBaseUrl, "boolean");
  });

  it("get_ai_usage returns totals and free-key model with no ₹", async () => {
    const r = await callTool("get_ai_usage", { period: "last30" });
    assert.notEqual(r.isError, true, r.content?.[0]?.text);
    const body = JSON.parse(r.content[0]!.text);
    const data = body.data ?? body;
    assert.equal(data.organizationId, ORG);
    assert.ok(data.totals);
    assert.ok(Array.isArray(data.byModel));
    const groq = data.byModel.find((m: { provider: string }) => m.provider === "groq");
    assert.ok(groq, "expected groq model row");
    assert.equal(groq.paidTokens, 0);
    assert.ok(groq.freeTokens > 0);
    assert.equal(groq.estimateInrLabel, "—");
    assert.equal(groq.rateInOut, null);
  });

  it("get_ai_usage defaults period when args empty", async () => {
    const r = await callTool("get_ai_usage", {});
    assert.notEqual(r.isError, true, r.content?.[0]?.text);
    const body = JSON.parse(r.content[0]!.text);
    const data = body.data ?? body;
    assert.equal(data.period, "last30");
  });

  it("rejects keys without interviews:read", async () => {
    const { key, hash, prefix } = keys.generateApiKey("live");
    db.tables["public.api_keys"].push({
      id: "key-forms",
      name: "forms-only",
      keyHash: hash,
      keyPrefix: prefix,
      environment: "live",
      isActive: true,
      revokedAt: null,
      expiresAt: null,
      userId: ADMIN,
      organizationId: ORG,
      scopes: ["forms:read"],
    });
    const a = await auth.validateApiKey(
      new Request("https://app.test/api/mcp", { headers: { authorization: `Bearer ${key}` } }),
      null,
    );
    assert.ok(!(a instanceof Response));
    const server = mcp.buildMcpServer(a, new Request("https://app.test/api/mcp"));
    const tool = (server as any)._registeredTools.get_ai_usage;
    const r = (await tool.handler({ period: "last7" }, {})) as {
      isError?: boolean;
      content: { text: string }[];
    };
    assert.equal(r.isError, true);
    assert.match(r.content[0]!.text, /interviews:read/);
  });
});
