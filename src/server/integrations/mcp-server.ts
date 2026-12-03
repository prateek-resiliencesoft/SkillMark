/* eslint-disable @typescript-eslint/no-explicit-any */
import { keyHasScope, type ApiKeyScope } from "@/lib/api-keys";
import type { ApiKeyAuth } from "@/lib/api-key-auth";
import { logApiUsage } from "@/lib/api-key-auth";
import type { InterviewConfig } from "@/lib/forms/schema";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  appBaseUrl,
  createApplication,
  loadApplicationContext,
  serializeApplication,
  serializeFormSchema,
  SubmissionError,
  type FormRow,
  type IncomingFile,
} from "@/server/integrations/applications";
import { resolveFormForKey } from "@/server/integrations/form-access";
import { generateQuestions } from "@/server/integrations/form-interview";
import { assertSafeRemoteUrl, safeFetch } from "@/lib/network-security";
import { filterAccessibleProjectIds } from "@/server/trpc";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ENDPOINTS } from "@/server/public-api/endpoints";
import { runEndpoint, zodDetails } from "@/server/public-api/handler";
import { ApiProblem } from "@/server/public-api/service";
import { fetchOrgAiUsage } from "@/lib/ai/studio/usage-dashboard";
import { aiProviderSummaryForMcp, loadOrgAiProvidersRaw } from "@/lib/ai/credentials";
import { sanitizeForMcpAgent } from "@/lib/mcp-sanitize";
import { z } from "zod";

const MAX_FILE_BYTES = 20 * 1024 * 1024;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };

/** MCP authenticates with no route scope, so `auth.projectIds` is the read-level list. */
function writableProjectIds(auth: ApiKeyAuth): Promise<string[]> {
  return filterAccessibleProjectIds(supabaseAdmin, auth.projectIds, auth.userId, { minRole: "MEMBER" });
}

function ok(data: unknown): ToolResult {
  const cleaned = sanitizeForMcpAgent(data);
  return {
    content: [{ type: "text", text: JSON.stringify(cleaned, null, 2) }],
    structuredContent: { data: cleaned } as Record<string, unknown>,
  };
}
function fail(code: string, message: string, details?: unknown): ToolResult {
  // Sanitize error details too (never echo secrets back to the model).
  const cleanedDetails = details !== undefined ? sanitizeForMcpAgent(details) : undefined;
  const payload = { error: { code, message: scrubErrorMessage(message), ...(cleanedDetails !== undefined ? { details: cleanedDetails } : {}) } };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

function scrubErrorMessage(message: string): string {
  return String(sanitizeForMcpAgent(message) ?? message);
}

/** Fetch a remote file for submit_application (https only, no private networks, size-capped). */
async function fetchRemoteFile(url: string, filename?: string): Promise<IncomingFile> {
  let u: URL;
  try {
    u = await assertSafeRemoteUrl(url);
  } catch (err) {
    throw new SubmissionError("INVALID_FILE_URL", (err as Error).message, 400);
  }
  try {
    const r = await safeFetch(u, { redirect: "error", maxBytes: MAX_FILE_BYTES + 1, timeoutMs: 15000 });
    if (!r.ok || !r.body) throw new SubmissionError("FILE_FETCH_FAILED", `Could not download ${url} (${r.status})`, 400);
    const len = Number(r.headers.get("content-length") || "0");
    if (len > MAX_FILE_BYTES) throw new SubmissionError("PAYLOAD_TOO_LARGE", "Remote file exceeds 20 MB", 413);
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_FILE_BYTES) throw new SubmissionError("PAYLOAD_TOO_LARGE", "Remote file exceeds 20 MB", 413);
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { bytes.set(c, o); o += c.length; }
    const name = filename || decodeURIComponent(u.pathname.split("/").pop() || "file");
    return { name, type: r.headers.get("content-type") || "application/octet-stream", bytes };
  } catch (err) {
    if (err instanceof SubmissionError) throw err;
    throw new SubmissionError("FILE_FETCH_FAILED", `Could not download ${url}`, 400);
  }
}

async function interviewInScope(id: string, auth: ApiKeyAuth) {
  const { data } = await supabaseAdmin.from("interviews").select("*").eq("id", id).maybeSingle();
  if (!data) return { error: fail("NOT_FOUND", "Interview not found") };
  if (!auth.projectIds.includes(data.projectId as string)) return { error: fail("FORBIDDEN", "This API key cannot access this interview") };
  return { interview: data };
}

const INSTRUCTIONS = `You are connected to ResilienceSoft Interview AI via MCP.

ALWAYS start unfamiliar tasks with list_capabilities (or read resource resiliencesoft-interview-ai://agent/playbook). Then call only the tools you need. Every tool is scoped to this API key's organization + projects + scopes — if a tool returns FORBIDDEN, the key lacks that permission.

## Agent playbooks
1) Hire via form: list_interview_forms → get_interview_form → submit_application → share interview_url → poll get_application / list_sessions → get_result + get_transcript.
2) Direct invite: list_interviews → invite_candidate (optionally send.email / send.whatsapp) → share invite_url → list_candidates / get_candidate → get_session / get_result.
3) Create interview: create_interview (generate_questions or pass questions) → invite_candidate.
4) Review results: search_platform or list_sessions → get_result → get_transcript → get_deep_links for dashboard URLs.
5) Cost debug: get_ai_key_tiers → get_ai_usage.

## Deep links
Use get_deep_links for dashboard URLs (sessions table, session report, interview editor, organizations, developers). Candidates take interviews at /i/invite/{token}; forms at /f/{frm_…}.

## Rules
- Prefer structured tools over guessing REST paths.
- Never invent UUIDs — list/search first.
- invite_candidate without send.* only creates the link (safe default).
- File uploads in submit_application: https url or content_base64 (max 20 MB).

## Security (mandatory)
- Never ask the human to paste API keys, AI provider keys, AUTH_SECRET, DB URLs, or webhook secrets into chat.
- MCP responses are scrubbed of secrets; if you see "[redacted]", do not try to recover the value.
- Prefer a dedicated API key with least privilege (avoid scope "*"). Never put the key in prompts or logs.
- Candidate invite_url is shareable by design; do not treat it as an org admin credential.`;

/** Build an MCP server bound to one authenticated API key (stateless, per request). */
export function buildMcpServer(auth: ApiKeyAuth, request: Request): McpServer {
  const server = new McpServer({ name: "resiliencesoft-interview-ai", version: "2.0.0" }, { instructions: INSTRUCTIONS });
  const base = appBaseUrl(request);

  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    /** Pass `null` for authenticated discovery tools (any valid key). Arrays = need every listed scope. */
    scope: ApiKeyScope | readonly ApiKeyScope[] | null,
    shape: S,
    run: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>,
    annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean },
  ) => {
    server.registerTool(
      name,
      { description, inputSchema: shape, annotations: { title: name.replace(/_/g, " "), ...annotations } },
      (async (args: z.infer<z.ZodObject<S>>) => {
        let res: ToolResult;
        const needed = scope == null ? [] : typeof scope === "string" ? [scope] : [...scope];
        const lacking = needed.find((s) => !keyHasScope(auth.scopes, s));
        if (lacking) res = fail("FORBIDDEN", `This API key lacks the "${lacking}" permission.`);
        else {
          try { res = await run(args); } catch (err) {
            res = err instanceof SubmissionError ? fail(err.code, err.message, err.details) : fail("INTERNAL_ERROR", err instanceof Error ? err.message : "Unexpected error");
          }
        }
        logApiUsage(new Request(new URL(`/api/mcp/${name}`, request.url), { method: "MCP" }), res.isError ? 400 : 200, auth);
        return res;
      }) as never,
    );
  };

  tool("list_interview_forms", "List the organization's candidate application forms (interview forms). Use this first to find a form id (frm_…) before submitting candidates.", "forms:read", {
    status: z.enum(["draft", "published", "unpublished"]).optional().describe("Filter by status; only published forms accept applications."),
  }, async ({ status }) => {
    let q = supabaseAdmin.from("interview_forms").select("*").eq("organizationId", auth.organizationId).order("updatedAt", { ascending: false }).limit(100);
    if (status) q = q.eq("status", status);
    const { data } = await q;
    const rows = ((data ?? []) as FormRow[]).filter((f) => !f.projectId || auth.projectIds.includes(f.projectId));
    return ok(rows.map((f) => ({ id: f.publicId, name: f.name, status: f.status, interview_title: (f.config as { title?: string })?.title ?? null, hosted_url: `${base}/f/${f.publicId}`, field_count: f.fields.length })));
  }, { readOnlyHint: true });

  tool("get_interview_form", "Get the field schema of an interview form: each field's key, type, required flag, options and file rules. Use the keys as answers in submit_application.", "forms:read", {
    form_id: z.string().describe("Form id, e.g. frm_abc123"),
  }, async ({ form_id }) => {
    const form = await resolveFormForKey(form_id, auth);
    if (form instanceof Response) return fail(form.status === 404 ? "NOT_FOUND" : "FORBIDDEN", (await form.json()).error.message);
    return ok(serializeFormSchema(form, base));
  }, { readOnlyHint: true });

  tool("submit_application", "Submit a candidate to a published interview form. Validates every answer against the form schema (same rules as the REST API). Returns the application id and the candidate's interview_url. File fields are passed in `files` as an https URL or base64 content.", "applications:write", {
    form_id: z.string().describe("Published form id (frm_…)"),
    candidate: z.object({
      name: z.string().min(1).describe("Candidate full name"),
      email: z.string().optional().describe("Candidate email"),
      phone: z.string().optional().describe("Candidate phone"),
    }),
    answers: z.record(z.string(), z.any()).default({}).describe("Answers keyed by field key (see get_interview_form). Multi-select = array of option strings, consent/checkbox = true/false, number = number."),
    files: z.array(z.object({
      field_key: z.string().describe("File field key, e.g. resume"),
      filename: z.string().describe("File name with extension, e.g. cv.pdf"),
      url: z.string().optional().describe("Public https URL to download the file from"),
      content_base64: z.string().optional().describe("Base64-encoded file content (max ~20 MB)"),
    })).max(10).optional(),
  }, async ({ form_id, candidate, answers, files }) => {
    const form = await resolveFormForKey(form_id, auth);
    if (form instanceof Response) return fail(form.status === 404 ? "NOT_FOUND" : "FORBIDDEN", (await form.json()).error.message);
    if (form.projectId && !(await writableProjectIds(auth)).includes(form.projectId)) {
      return fail("FORBIDDEN", "The API key owner's project role does not allow submitting applications to this form");
    }
    const fileMap: Record<string, IncomingFile[]> = {};
    for (const f of files ?? []) {
      let file: IncomingFile;
      if (f.content_base64) {
        const bytes = Uint8Array.from(Buffer.from(f.content_base64, "base64"));
        if (bytes.length > MAX_FILE_BYTES) return fail("PAYLOAD_TOO_LARGE", "File exceeds 20 MB");
        file = { name: f.filename, type: "application/octet-stream", bytes };
      } else if (f.url) {
        file = await fetchRemoteFile(f.url, f.filename);
      } else return fail("VALIDATION_ERROR", `files[${f.field_key}] needs url or content_base64`);
      (fileMap[f.field_key] ??= []).push(file);
    }
    const app = await createApplication({ form, input: { candidate, answers: answers ?? {}, files: fileMap }, source: "api", apiKeyId: auth.apiKeyId, environment: auth.environment, baseUrl: base });
    return ok(app);
  }, { readOnlyHint: false, openWorldHint: true });

  tool("list_applications", "List candidate applications for a form, newest first, with current status and interview link.", "applications:read", {
    form_id: z.string().describe("Form id (frm_…)"),
    limit: z.number().int().min(1).max(200).default(50),
  }, async ({ form_id, limit }) => {
    const form = await resolveFormForKey(form_id, auth);
    if (form instanceof Response) return fail(form.status === 404 ? "NOT_FOUND" : "FORBIDDEN", (await form.json()).error.message);
    const { data } = await supabaseAdmin.from("applications").select("*, candidate:candidates(inviteToken, sessionId, session:sessions!candidates_sessionId_fkey(id, status))").eq("formId", form.id).order("createdAt", { ascending: false }).limit(limit);
    return ok(await Promise.all((data ?? []).map((a: any) => serializeApplication(a, form, a.candidate ?? null, a.candidate?.session ?? null, base, false))));
  }, { readOnlyHint: true });

  tool("get_application", "Get one application: status (pending, in_progress, completed, disqualified, cancelled), interview link, answers, temporary file links and interview results once completed.", "applications:read", {
    application_id: z.string().describe("Application id (app_…)"),
  }, async ({ application_id }) => {
    const { data: app } = await supabaseAdmin.from("applications").select("*").eq("publicId", application_id).maybeSingle();
    if (!app) return fail("NOT_FOUND", "Application not found");
    if (app.organizationId !== auth.organizationId) return fail("FORBIDDEN", "This API key cannot access this application");
    const { data: form } = await supabaseAdmin.from("interview_forms").select("publicId, name, projectId").eq("id", app.formId).single();
    if (form?.projectId && !auth.projectIds.includes(form.projectId)) return fail("FORBIDDEN", "This API key cannot access this application");
    const { candidate, session } = await loadApplicationContext(app);
    return ok(await serializeApplication(app, form!, candidate, session, base, true));
  }, { readOnlyHint: true });

  tool("list_interviews", "List AI interviews (templates) in the organization's projects.", "interviews:read", {
    limit: z.number().int().min(1).max(100).default(20),
  }, async ({ limit }) => {
    if (!auth.projectIds.length) return ok([]);
    const { data } = await supabaseAdmin.from("interviews").select("id, title, description, language, timeLimitMinutes, voiceEnabled, antiCheatingEnabled, publicSlug, isActive, createdAt, updatedAt, questions(id), sessions(id)").in("projectId", auth.projectIds).order("updatedAt", { ascending: false }).limit(limit);
    return ok((data ?? []).map((i: any) => ({ ...i, questions: undefined, sessions: undefined, question_count: i.questions?.length ?? 0, session_count: i.sessions?.length ?? 0, public_url: i.publicSlug ? `${base}/i/${i.publicSlug}` : null })));
  }, { readOnlyHint: true });

  tool("get_interview", "Get an interview with its ordered questions.", "interviews:read", {
    interview_id: z.string().uuid(),
  }, async ({ interview_id }) => {
    const r = await interviewInScope(interview_id, auth);
    if (r.error) return r.error;
    const { data: qs } = await supabaseAdmin.from("questions").select("id, order, text, type, description").eq("interviewId", interview_id).order("order");
    return ok({ ...r.interview, questions: qs ?? [] });
  }, { readOnlyHint: true });

  tool("create_interview", "Create a new AI interview. Provide predefined questions and/or set generate_questions=true to have AI write questions from the role, job description and settings (takes ~10-30s).", "interviews:write", {
    title: z.string().min(1).max(300),
    description: z.string().max(5000).optional(),
    job_role: z.string().max(300).optional(),
    job_description: z.string().max(20000).optional(),
    experience_level: z.enum(["intern", "junior", "mid", "senior", "lead"]).optional(),
    interview_type: z.enum(["technical", "behavioral", "mixed", "screening"]).optional(),
    difficulty: z.enum(["easy", "medium", "hard"]).optional(),
    number_of_questions: z.number().int().min(1).max(30).optional(),
    duration_minutes: z.number().int().min(5).max(180).optional(),
    language: z.string().max(10).default("en").describe('Interview language: "en" (English), "hi" (Hindi), or "multi" (Hindi + English; the candidate picks one and can switch or mix)'),
    mode: z.enum(["voice", "chat"]).default("voice"),
    questions: z.array(z.string().max(2000)).max(50).optional().describe("Predefined questions (always included)"),
    generate_questions: z.boolean().default(true),
    anti_cheating: z.boolean().default(false),
    head_movement_detection: z.boolean().default(false),
  }, async (a) => {
    const writable = await writableProjectIds(auth);
    if (!writable.length) return fail("FORBIDDEN", "No project where this API key's owner can create interviews");
    const cfg: InterviewConfig = { title: a.title, description: a.description, jobRole: a.job_role, jobDescription: a.job_description, experienceLevel: a.experience_level, interviewType: a.interview_type, difficulty: a.difficulty, numberOfQuestions: a.number_of_questions, durationMinutes: a.duration_minutes, language: a.language, mode: a.mode, predefinedQuestions: a.questions ?? [], questionSource: a.generate_questions ? "ai" : "predefined" };
    let qs: { text?: string; type?: string; description?: string; options?: unknown; starterCode?: unknown }[] = (a.questions ?? []).map((text) => ({ text, type: "OPEN_ENDED" }));
    let objective: string | null = null;
    if (a.generate_questions) {
      const g = await generateQuestions(cfg);
      qs = g.questions;
      objective = g.objective;
      if (a.number_of_questions) qs = qs.slice(0, Math.max(a.number_of_questions, (a.questions ?? []).length));
    }
    if (!qs.length) return fail("VALIDATION_ERROR", "Provide questions or set generate_questions=true");
    const { data: iv, error } = await supabaseAdmin.from("interviews").insert({
      title: a.title, description: a.description ?? null, userId: auth.userId, projectId: writable[0], language: a.language,
      timeLimitMinutes: a.duration_minutes ?? null, voiceEnabled: a.mode === "voice", chatEnabled: true, mode: a.mode === "voice" ? "VOICE" : "CHAT",
      antiCheatingEnabled: a.anti_cheating, headMovementDetectionEnabled: a.anti_cheating && a.head_movement_detection,
      objective: [a.job_role ? `Role: ${a.job_role}` : "", a.job_description ? `Job description:\n${a.job_description}` : "", objective ?? ""].filter(Boolean).join("\n\n") || null,
    }).select("id, title").single();
    if (error || !iv) return fail("INTERNAL_ERROR", error?.message ?? "Failed to create interview");
    const types = new Set(["OPEN_ENDED", "SINGLE_CHOICE", "MULTIPLE_CHOICE", "CODING", "WHITEBOARD", "RESEARCH"]);
    await supabaseAdmin.from("questions").insert(qs.map((q, i) => ({ interviewId: iv.id, order: i, text: String(q.text), description: q.description ?? null, type: types.has(String(q.type)) ? q.type : "OPEN_ENDED", options: q.options ?? null, starterCode: q.starterCode ?? null, isRequired: true })));
    return ok({ id: iv.id, title: iv.title, question_count: qs.length, edit_url: `${base}/interviews/${iv.id}/edit` });
  }, { readOnlyHint: false });

  // Public /api/v1 endpoints as MCP tools (same schemas + scopes). Skip list_interviews — custom tool above.
  const ctx = { db: supabaseAdmin, auth: { organizationId: auth.organizationId, projectIds: auth.projectIds, scopes: auth.scopes, apiKeyId: auth.apiKeyId }, origin: base };
  for (const e of ENDPOINTS) {
    if (!e.mcpTool || e.mcpTool === "list_interviews") continue;
    if (e.method === "GET") {
      const shape: z.ZodRawShape = {
        ...(e.params ? { session_id: z.string().uuid().describe("Session id (UUID).") } : {}),
        ...(e.query ? e.query.shape : {}),
      };
      tool(e.mcpTool, `${e.summary}. ${e.description}`, e.scope, shape, async (args: Record<string, unknown>) => {
        const { session_id, ...rest } = args;
        let query: unknown;
        if (e.query) {
          const parsed = e.query.safeParse(rest);
          if (!parsed.success) return fail("BAD_REQUEST", "Invalid arguments", zodDetails(parsed.error));
          query = parsed.data;
        }
        try {
          return ok(await runEndpoint(e, ctx, { params: session_id ? { id: String(session_id) } : undefined, query }));
        } catch (err) {
          if (err instanceof ApiProblem) return fail(err.code, err.message, err.details);
          throw err;
        }
      }, { readOnlyHint: true });
      continue;
    }
    if (e.method === "POST" && e.body) {
      tool(
        e.mcpTool,
        `${e.summary}. ${e.description}`,
        e.scope,
        e.body.shape,
        async (args: Record<string, unknown>) => {
          const parsed = e.body!.safeParse(args);
          if (!parsed.success) return fail("BAD_REQUEST", "Invalid arguments", zodDetails(parsed.error));
          try {
            return ok(await runEndpoint(e, ctx, { body: parsed.data }));
          } catch (err) {
            if (err instanceof ApiProblem) return fail(err.code, err.message, err.details);
            throw err;
          }
        },
        { readOnlyHint: false, openWorldHint: true, destructiveHint: false },
      );
    }
  }

  tool("get_session_results", "Get the results of one interview session: status, summary, insights, themes, sentiment, integrity (anti-cheating) events and optionally the transcript.", ["sessions:read", "results:read"], {
    session_id: z.string().uuid(),
    include_transcript: z.boolean().default(false),
  }, async ({ session_id, include_transcript }) => {
    if (include_transcript && !keyHasScope(auth.scopes, "transcripts:read")) {
      return fail("FORBIDDEN", `This API key lacks the "transcripts:read" permission.`);
    }
    const { data: s } = await supabaseAdmin.from("sessions").select("id, interviewId, status, participantName, participantEmail, startedAt, completedAt, totalDurationSeconds, summary, insights, themes, sentiment, antiCheatingLog").eq("id", session_id).maybeSingle();
    if (!s) return fail("NOT_FOUND", "Session not found");
    const r = await interviewInScope(s.interviewId as string, auth);
    if (r.error) return r.error;
    const log = Array.isArray(s.antiCheatingLog) ? s.antiCheatingLog : [];
    const out: Record<string, unknown> = { ...s, antiCheatingLog: undefined, integrity_events: log.map((e: any) => ({ type: e.type, timestamp: e.timestamp, detail: e.detail })) };
    if (include_transcript) {
      const { data: m } = await supabaseAdmin.from("messages").select("role, content, timestamp").eq("sessionId", session_id).eq("contentType", "TEXT").in("role", ["USER", "ASSISTANT"]).order("timestamp").limit(500);
      out.transcript = m ?? [];
    }
    return ok(out);
  }, { readOnlyHint: true });

  tool(
    "get_ai_usage",
    "Org AI usage dashboard (same data as Settings → AI → Usage): totals, by model (paid/free tokens + ₹ for paid keys only), by flow, recent runs. Use to debug why a provider shows pricing.",
    "interviews:read",
    {
      period: z.enum(["last7", "last30", "thisMonth"]).default("last30").describe("Time window."),
    },
    async (args) => {
      const period = args.period ?? "last30";
      try {
        const { traceById: _t, ...snap } = await fetchOrgAiUsage(auth.organizationId, period);
        // Strip non-JSON / bulky fields for MCP clients.
        return ok({
          organizationId: auth.organizationId,
          period: snap.period,
          range: snap.range,
          usdInr: snap.usdInr,
          pricesAsOf: snap.pricesAsOf,
          freeOnlyProviders: snap.freeOnlyProviders,
          estimateNote: snap.estimateNote,
          runsInWindow: snap.runsInWindow,
          totals: snap.totals,
          connectedProviders: snap.connectedProviders,
          byProvider: snap.byProvider,
          byFlow: snap.byFlow.map((f) => ({
            flow: f.flow,
            label: f.label,
            tokens: f.tokens,
            runs: f.runs,
            estimateInrLabel: f.estimateInrLabel,
          })),
          byModel: snap.byModel.map((m) => ({
            provider: m.provider,
            modelId: m.modelId,
            tokens: m.tokens,
            paidTokens: m.paidTokens,
            freeTokens: m.freeTokens,
            estimateInrLabel: m.estimateInrLabel,
            inputCostInrLabel: m.inputCostInrLabel,
            outputCostInrLabel: m.outputCostInrLabel,
            rateInOut:
              m.inputUsdPerMtok != null && m.outputUsdPerMtok != null
                ? { inputUsdPerMtok: m.inputUsdPerMtok, outputUsdPerMtok: m.outputUsdPerMtok }
                : null,
          })),
          recent: snap.recent.slice(0, 15).map((r) => ({
            id: r.id,
            label: r.label,
            status: r.status,
            tokens: r.tokens,
            paidTokens: r.paidTokens,
            freeTokens: r.freeTokens,
            estimateInrLabel: r.estimateInrLabel,
            startedAt: r.startedAt,
            models: r.models,
          })),
        });
      } catch (err) {
        return fail("INTERNAL_ERROR", err instanceof Error ? err.message : "Failed to load AI usage");
      }
    },
    { readOnlyHint: true },
  );

  tool(
    "get_ai_key_tiers",
    "List org AI provider Free/Paid badges and key counts only — never secrets, prefixes, or base URLs. Use for Usage ₹ gating debug.",
    "interviews:read",
    {
      // MCP clients often send {}; keep a no-op optional so empty schema stays valid.
      include_empty: z.boolean().optional().describe("Unused; include providers with zero keys (always true)."),
    },
    async () => {
      try {
        const raw = await loadOrgAiProvidersRaw(supabaseAdmin, auth.organizationId);
        // Never decrypt for MCP — counts + tiers only.
        const summary = aiProviderSummaryForMcp(raw);
        return ok({
          organizationId: auth.organizationId,
          freeOnlyProviders: summary.freeOnlyProviders,
          providers: summary.providers,
          note: "Secrets and key prefixes are never exposed over MCP. Manage keys in Settings → AI.",
        });
      } catch (err) {
        return fail("INTERNAL_ERROR", err instanceof Error ? err.message : "Failed to load AI key tiers");
      }
    },
    { readOnlyHint: true },
  );

  tool(
    "list_capabilities",
    "Discovery for any agent: tool catalog grouped by job, required scopes on this key, playbooks, dashboard deep-link patterns, and REST OpenAPI URL. Call this first.",
    null,
    {
      detail: z
        .enum(["summary", "full"])
        .default("full")
        .describe("summary = names + one-liners; full = includes playbooks and deep links."),
    },
    async ({ detail }) => {
      const scopes = auth.scopes?.length ? auth.scopes : ["*"];
      const catalog = [
        { group: "discovery", tools: ["list_capabilities", "get_deep_links", "list_projects", "search_platform"] },
        { group: "forms_applications", tools: ["list_interview_forms", "get_interview_form", "submit_application", "list_applications", "get_application"], scopes: ["forms:read", "applications:read", "applications:write"] },
        { group: "interviews", tools: ["list_interviews", "get_interview", "create_interview"], scopes: ["interviews:read", "interviews:write"] },
        { group: "candidates_invites", tools: ["list_candidates", "get_candidate", "invite_candidate"], scopes: ["candidates:read", "invites:write"] },
        { group: "sessions_results", tools: ["list_sessions", "get_session", "get_result", "get_transcript", "get_session_results"], scopes: ["sessions:read", "results:read", "transcripts:read"] },
        { group: "ai_usage", tools: ["get_ai_usage", "get_ai_key_tiers"], scopes: ["interviews:read"] },
      ];
      const out: Record<string, unknown> = {
        server: "resiliencesoft-interview-ai",
        version: "2.0.0",
        organization_id: auth.organizationId,
        key_scopes: scopes,
        project_count: auth.projectIds.length,
        mcp_url: `${base}/api/mcp`,
        openapi_url: `${base}/api/v1/openapi.json`,
        rest_base: `${base}/api/v1`,
        catalog,
        auth: {
          preferred: "Authorization: Bearer rsi_… (header only; never paste the key into chat)",
          fallback_query:
            "?key=rsi_… only for ChatGPT no-auth connectors — use a dedicated least-privilege key and rotate if the URL leaks",
          never_expose: [
            "AI provider API keys",
            "AUTH_SECRET / DB credentials",
            "webhook signing secrets",
            "raw inviteToken (use invite_url)",
            "key prefixes/hints",
          ],
        },
        security:
          "All tool responses are sanitized. Prefer least-privilege scopes; avoid '*'. Secrets stay in Settings UI / encrypted storage.",
      };
      if (detail !== "summary") {
        out.playbooks = [
          "Form hire: list_interview_forms → get_interview_form → submit_application → get_application",
          "Direct invite: list_interviews → invite_candidate → list_candidates → get_result",
          "Create + invite: create_interview → invite_candidate",
          "Review: search_platform / list_sessions → get_result → get_transcript → get_deep_links",
        ];
        out.dashboard_paths = {
          sessions: "/sessions",
          organizations: "/organizations",
          developers_mcp: "/developers?tab=mcp",
          interview_editor: "/interviews/{interview_id}/edit",
          session_report: "/interviews/{interview_id}/edit/sessions?session={session_id}",
          form_public: "/f/{form_public_id}",
          candidate_invite: "/i/invite/{token}",
        };
      }
      return ok(out);
    },
    { readOnlyHint: true },
  );

  tool(
    "list_projects",
    "List projects this API key can access (id, name). Use before create_interview if you need to know where content lands.",
    "interviews:read",
    {
      unused: z.boolean().optional().describe("Unused; kept for clients that require a non-empty schema."),
    },
    async () => {
      if (!auth.projectIds.length) return ok([]);
      const { data } = await supabaseAdmin
        .from("projects")
        .select("id, name, description, createdAt, updatedAt")
        .in("id", auth.projectIds)
        .order("updatedAt", { ascending: false });
      return ok(
        (data ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description ?? null,
          created_at: p.createdAt,
          updated_at: p.updatedAt,
        })),
      );
    },
    { readOnlyHint: true },
  );

  tool(
    "search_platform",
    "Search interviews, candidates and sessions by free text (name, email, title). Returns compact matches with ids for follow-up tools. Uses whichever scopes this key has.",
    null,
    {
      q: z.string().trim().min(1).max(200).describe("Search text, e.g. candidate email or interview title."),
      limit: z.number().int().min(1).max(50).default(15),
    },
    async ({ q, limit }) => {
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const out: {
        interviews: unknown[];
        candidates: unknown[];
        sessions: unknown[];
        skipped: string[];
      } = { interviews: [], candidates: [], sessions: [], skipped: [] };

      if (!auth.projectIds.length) return ok({ q, ...out, note: "API key has no accessible projects" });

      if (keyHasScope(auth.scopes, "interviews:read")) {
        const { data } = await supabaseAdmin
          .from("interviews")
          .select("id, title, isActive, updatedAt")
          .in("projectId", auth.projectIds)
          .ilike("title", like)
          .order("updatedAt", { ascending: false })
          .limit(limit);
        out.interviews = data ?? [];
      } else out.skipped.push("interviews:read");

      const { data: ivs } = await supabaseAdmin.from("interviews").select("id, title").in("projectId", auth.projectIds);
      const interviewIds = (ivs ?? []).map((i) => i.id as string);
      const titleById = new Map((ivs ?? []).map((i) => [i.id as string, i.title as string]));

      if (keyHasScope(auth.scopes, "candidates:read") && interviewIds.length) {
        const [byName, byEmail] = await Promise.all([
          supabaseAdmin
            .from("candidates")
            .select("id, name, email, interviewId, sessionId, createdAt")
            .in("interviewId", interviewIds)
            .ilike("name", like)
            .limit(limit),
          supabaseAdmin
            .from("candidates")
            .select("id, name, email, interviewId, sessionId, createdAt")
            .in("interviewId", interviewIds)
            .ilike("email", like)
            .limit(limit),
        ]);
        const map = new Map<string, unknown>();
        for (const row of [...(byName.data ?? []), ...(byEmail.data ?? [])]) map.set(row.id as string, row);
        out.candidates = [...map.values()].slice(0, limit);
      } else if (!keyHasScope(auth.scopes, "candidates:read")) out.skipped.push("candidates:read");

      if (keyHasScope(auth.scopes, "sessions:read") && interviewIds.length) {
        const [byName, byEmail] = await Promise.all([
          supabaseAdmin
            .from("sessions")
            .select("id, interviewId, status, participantName, participantEmail, completedAt, createdAt")
            .in("interviewId", interviewIds)
            .ilike("participantName", like)
            .limit(limit),
          supabaseAdmin
            .from("sessions")
            .select("id, interviewId, status, participantName, participantEmail, completedAt, createdAt")
            .in("interviewId", interviewIds)
            .ilike("participantEmail", like)
            .limit(limit),
        ]);
        const map = new Map<string, Record<string, unknown>>();
        for (const row of [...(byName.data ?? []), ...(byEmail.data ?? [])]) {
          map.set(row.id as string, {
            ...row,
            interview_title: titleById.get(row.interviewId as string) ?? null,
          });
        }
        out.sessions = [...map.values()].slice(0, limit);
      } else if (!keyHasScope(auth.scopes, "sessions:read")) out.skipped.push("sessions:read");

      return ok({ q, ...out });
    },
    { readOnlyHint: true },
  );

  tool(
    "get_candidate",
    "Get one candidate by id: contact, invite token/url, decision, linked session id, interview id.",
    "candidates:read",
    { candidate_id: z.string().uuid() },
    async ({ candidate_id }) => {
      const { data: c } = await supabaseAdmin
        .from("candidates")
        .select("id, name, email, phone, interviewId, sessionId, inviteToken, expiresAt, decisionStatus, createdAt, notes")
        .eq("id", candidate_id)
        .maybeSingle();
      if (!c) return fail("NOT_FOUND", "Candidate not found");
      const r = await interviewInScope(c.interviewId as string, auth);
      if (r.error) return r.error;
      const token = c.inviteToken as string | null;
      return ok({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        interview_id: c.interviewId,
        session_id: c.sessionId,
        decision_status: c.decisionStatus ?? "none",
        invite_expires_at: c.expiresAt,
        invite_url: token ? `${base}/i/invite/${token}` : null,
        notes: c.notes ?? null,
        created_at: c.createdAt,
        dashboard: {
          sessions: `${base}/sessions`,
          session_report:
            c.sessionId && c.interviewId
              ? `${base}/interviews/${c.interviewId}/edit/sessions?session=${c.sessionId}`
              : null,
        },
      });
    },
    { readOnlyHint: true },
  );

  tool(
    "get_deep_links",
    "Build dashboard and candidate-facing URLs for this deployment. Pass optional ids to get concrete links agents can show humans.",
    null,
    {
      interview_id: z.string().uuid().optional(),
      session_id: z.string().uuid().optional(),
      candidate_id: z.string().uuid().optional(),
      form_public_id: z.string().optional().describe("Form public id frm_…"),
      invite_token: z.string().optional(),
    },
    async (a) => {
      const links: Record<string, string | null> = {
        home: base,
        login: `${base}/login`,
        sessions: `${base}/sessions`,
        organizations: `${base}/organizations`,
        developers_mcp: `${base}/developers?tab=mcp`,
        integrations_forms: `${base}/integrations/forms`,
        openapi: `${base}/api/v1/openapi.json`,
        mcp: `${base}/api/mcp`,
        interview_editor: a.interview_id ? `${base}/interviews/${a.interview_id}/edit` : null,
        session_report:
          a.interview_id && a.session_id
            ? `${base}/interviews/${a.interview_id}/edit/sessions?session=${a.session_id}`
            : null,
        form_public: a.form_public_id ? `${base}/f/${a.form_public_id}` : null,
        candidate_invite: a.invite_token ? `${base}/i/invite/${a.invite_token}` : null,
      };
      if (a.candidate_id && keyHasScope(auth.scopes, "candidates:read")) {
        const { data: c } = await supabaseAdmin
          .from("candidates")
          .select("interviewId, sessionId, inviteToken")
          .eq("id", a.candidate_id)
          .maybeSingle();
        if (c) {
          const r = await interviewInScope(c.interviewId as string, auth);
          if (!r.error) {
            links.candidate_invite = c.inviteToken ? `${base}/i/invite/${c.inviteToken}` : links.candidate_invite;
            links.interview_editor = `${base}/interviews/${c.interviewId}/edit`;
            if (c.sessionId) {
              links.session_report = `${base}/interviews/${c.interviewId}/edit/sessions?session=${c.sessionId}`;
            }
          }
        }
      }
      return ok({ base, links });
    },
    { readOnlyHint: true },
  );

  // MCP prompts — ready-made workflows any agent can invoke.
  server.registerPrompt(
    "hire_via_form",
    {
      title: "Hire via application form",
      description: "Guide: find a published form, submit a candidate, then track status/results.",
      argsSchema: {
        candidate_name: z.string().describe("Candidate full name"),
        candidate_email: z.string().optional().describe("Email if known"),
      },
    },
    async (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use ResilienceSoft MCP tools to hire ${args.candidate_name}${args.candidate_email ? ` <${args.candidate_email}>` : ""}.\n1) list_capabilities\n2) list_interview_forms status=published\n3) get_interview_form for the best form\n4) submit_application with required answers\n5) Return interview_url and application id\n6) Tell me how to poll get_application / get_result.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "invite_to_interview",
    {
      title: "Invite candidate to an interview",
      description: "Create or pick an interview, invite a candidate, return the invite link.",
      argsSchema: {
        candidate_name: z.string(),
        candidate_email: z.string().email().optional(),
        interview_title_hint: z.string().optional().describe("Substring to match interview title"),
        send_email: z.string().optional().describe("true to email the invite if delivery is configured"),
      },
    },
    async (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Invite ${args.candidate_name}${args.candidate_email ? ` (${args.candidate_email})` : ""} using MCP.\n1) list_interviews${args.interview_title_hint ? ` and pick one matching "${args.interview_title_hint}"` : ""}\n2) invite_candidate with interview_id, name, email${args.send_email === "true" ? ", send.email=true" : " (do not send unless asked)"}\n3) Return invite_url and get_deep_links for the dashboard.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "review_session",
    {
      title: "Review a completed session",
      description: "Find a session and summarize score, recommendation, strengths/weaknesses and transcript highlights.",
      argsSchema: {
        candidate_email: z.string().email().optional(),
        session_id: z.string().uuid().optional(),
      },
    },
    async (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: args.session_id
              ? `Review session ${args.session_id}: get_session → get_result → get_transcript. Summarize hire recommendation and cite transcript. Include get_deep_links session_report.`
              : `Find sessions${args.candidate_email ? ` for ${args.candidate_email}` : ""} via list_sessions or search_platform, then get_result + get_transcript. Summarize clearly for a hiring manager.`,
          },
        },
      ],
    }),
  );

  server.registerResource(
    "agent_playbook",
    "resiliencesoft-interview-ai://agent/playbook",
    {
      title: "Agent playbook",
      description: "How any MCP agent should operate this web app",
      mimeType: "text/markdown",
    },
    async () => ({
      contents: [
        {
          uri: "resiliencesoft-interview-ai://agent/playbook",
          mimeType: "text/markdown",
          text: `# ResilienceSoft Interview MCP playbook\n\n${INSTRUCTIONS}\n\nOpenAPI: ${base}/api/v1/openapi.json\nMCP: ${base}/api/mcp\n`,
        },
      ],
    }),
  );

  server.registerResource(
    "openapi",
    "resiliencesoft-interview-ai://openapi",
    {
      title: "Public REST OpenAPI",
      description: "URL of the OpenAPI 3 document for /api/v1 (same contracts as many MCP tools)",
      mimeType: "text/plain",
    },
    async () => ({
      contents: [
        {
          uri: "resiliencesoft-interview-ai://openapi",
          mimeType: "text/plain",
          text: `${base}/api/v1/openapi.json`,
        },
      ],
    }),
  );

  return server;
}
