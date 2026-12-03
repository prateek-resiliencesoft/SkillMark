import "server-only";
import {
  AI_TASK_KINDS,
  aiProviderSummaryForMcp,
  decryptAiProviders,
  defaultModelForProvider,
  loadOrgAiBundle,
  loadOrgAiProvidersRaw,
  resolveCredentials,
  routingForTask,
  storedTaskModel,
} from "@/lib/ai/credentials";
import { loadPlatformAiPlain } from "@/lib/ai/platform-credentials";
import { nanoid } from "@/lib/id";
import { filterAccessibleProjectIds, hasProjectAccess } from "@/server/trpc";
import { getPermissions } from "@/server/permissions";
import { appRouter } from "@/server/routers/_app";
import { getPlatformRole, requireOrgAccess, requirePlatformAdmin } from "@/server/tenant";
import { verifyProjectAccess } from "@/server/batch-access";
import { tailorCandidates } from "@/server/candidate-tailoring";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getUserById } from "@/lib/users";
import type { SessionUser } from "@/lib/auth-session";
import { buildCandidatesFromResolved } from "./byok";
import { listConnectedProviderModels } from "./model-catalog";
import { canCallerUseTool, findToolDef, validateToolArgs } from "./tools/catalog";
import type {
  AssistantAudience,
  AssistantCallerContext,
  AvailableModelOption,
  ProviderCandidate,
} from "./types";

export async function resolveAssistantCaller(
  user: SessionUser,
  requestedOrgId: string | null | undefined,
  audience: AssistantAudience,
): Promise<AssistantCallerContext> {
  const platformRole = await getPlatformRole(supabaseAdmin, user.id);

  if (audience === "admin") {
    await requirePlatformAdmin(supabaseAdmin, user.id);
    return {
      userId: user.id,
      userName: String(user.user_metadata?.name ?? user.user_metadata?.full_name ?? "") || null,
      userEmail: user.email,
      platformRole,
      audience: "admin",
      orgId: null,
      orgRole: null,
      orgPlan: null,
      permissions: [],
      projectIds: [],
    };
  }

  let orgId = requestedOrgId?.trim() || null;
  if (!orgId) {
    const { data: mem } = await supabaseAdmin
      .from("organization_members")
      .select("organizationId")
      .eq("userId", user.id)
      .limit(1)
      .maybeSingle();
    orgId = (mem?.organizationId as string | undefined) ?? null;
  }

  if (!orgId) {
    return {
      userId: user.id,
      userName: String(user.user_metadata?.name ?? user.user_metadata?.full_name ?? "") || null,
      userEmail: user.email,
      platformRole,
      audience: "org",
      orgId: null,
      orgRole: null,
      orgPlan: null,
      permissions: [],
      projectIds: [],
    };
  }

  const { org, membership } = await requireOrgAccess(supabaseAdmin, orgId, user.id, {
    minRole: "VIEWER",
    allowWhenPaused: true,
  });
  const perms = await getPermissions(supabaseAdmin, orgId, user.id, membership.role);
  const { data: allProjects } = await supabaseAdmin.from("projects").select("id").eq("organizationId", orgId);
  const allProjIds = (allProjects ?? []).map((p: { id: string }) => p.id);
  const accessibleProjects = await filterAccessibleProjectIds(supabaseAdmin, allProjIds, user.id);

  return {
    userId: user.id,
    userName: String(user.user_metadata?.name ?? user.user_metadata?.full_name ?? "") || null,
    userEmail: user.email,
    platformRole,
    audience: "org",
    orgId,
    orgRole: membership.role,
    orgPlan: String(org.plan ?? "FREE"),
    permissions: Array.from(perms),
    projectIds: accessibleProjects,
  };
}

export async function resolveAssistantCandidates(
  orgId: string | null,
  audience: AssistantAudience,
): Promise<ProviderCandidate[]> {
  if (audience === "admin" || !orgId) {
    try {
      const plain = await loadPlatformAiPlain();
      return buildCandidatesFromResolved(resolveCredentials(plain), plain);
    } catch {
      const empty = decryptAiProviders({});
      return buildCandidatesFromResolved(resolveCredentials(empty), empty);
    }
  }
  const bundle = await loadOrgAiBundle(supabaseAdmin, orgId);
  return buildCandidatesFromResolved(bundle.creds, bundle.plain);
}

export async function listSafeAssistantModels(
  orgId: string | null,
  audience: AssistantAudience,
): Promise<AvailableModelOption[]> {
  const candidates = await resolveAssistantCandidates(orgId, audience);
  return listConnectedProviderModels(candidates);
}

export async function executeAssistantTool(
  caller: AssistantCallerContext,
  toolName: string,
  rawArgs: Record<string, unknown>,
  explicitUser?: SessionUser | null,
): Promise<Record<string, unknown>> {
  const def = findToolDef(toolName);
  if (!def) throw new Error(`Unknown tool: ${toolName}`);
  if (!canCallerUseTool(caller, def)) {
    throw new Error(`Permission denied for tool "${toolName}".`);
  }
  const checked = validateToolArgs(def, rawArgs);
  if (!checked.ok) {
    throw new Error(`Invalid arguments for "${toolName}": ${checked.error}`);
  }
  const args = checked.data;

  const user = explicitUser ?? (await getUserById(caller.userId));
  if (!user) throw new Error("Caller account is inactive or missing.");
  const trpc = appRouter.createCaller({ user, supabase: supabaseAdmin });

  switch (toolName) {
    // ── Org Read & Diagnostics ───────────────────────────────────────────────
    case "get_workspace_context": {
      if (!caller.orgId) return { hasOrg: false, nextStep: "/org/new" };
      const projects = await trpc.project.list({ organizationId: caller.orgId });
      const interviews = caller.permissions.includes("interviews.view")
        ? await trpc.interview.list({ organizationId: caller.orgId, limit: 10 })
        : [];
      const ivList = Array.isArray(interviews) ? interviews : (interviews as { items?: unknown[] })?.items ?? [];
      const aiRaw = await loadOrgAiProvidersRaw(supabaseAdmin, caller.orgId);
      const aiSummary = aiProviderSummaryForMcp(aiRaw);
      const configuredProviders = Object.entries(aiSummary.providers)
        .filter(([, v]) => v.keyCount > 0)
        .map(([k]) => k);
      const { data: integrations } = await supabaseAdmin
        .from("org_integrations")
        .select("resendApiKey, brevoApiKey, resilioApiKey, outboundWebhookUrl")
        .eq("organizationId", caller.orgId)
        .maybeSingle();
      return {
        organizationId: caller.orgId,
        orgPlan: caller.orgPlan,
        orgRole: caller.orgRole,
        projectCount: projects.length,
        defaultProjectId: projects[0]?.id ?? null,
        interviewSampleCount: ivList.length,
        configuredAiProviders: configuredProviders,
        emailConfigured: Boolean(integrations?.resendApiKey || integrations?.brevoApiKey),
        whatsappConfigured: Boolean(integrations?.resilioApiKey),
        webhookConfigured: Boolean(integrations?.outboundWebhookUrl),
        checklist: {
          hasProject: projects.length > 0,
          hasAiProvider: configuredProviders.length > 0,
          hasInterview: ivList.length > 0,
          hasMessaging: Boolean(integrations?.resendApiKey || integrations?.brevoApiKey || integrations?.resilioApiKey),
        },
      };
    }

    case "diagnose_ai_setup": {
      if (!caller.orgId) return { configured: false, reason: "No active organization" };
      const raw = await loadOrgAiProvidersRaw(supabaseAdmin, caller.orgId);
      const summary = aiProviderSummaryForMcp(raw);
      const plain = decryptAiProviders(raw);
      const creds = resolveCredentials(plain);
      const active = await listSafeAssistantModels(caller.orgId, caller.audience);
      const taskRouting = Object.fromEntries(
        AI_TASK_KINDS.map((task) => {
          const order = routingForTask(plain.routing, task, plain.taskModels);
          const available = order.filter((id) => creds[id].apiKeys.length > 0);
          const primary = available[0] ?? order[0];
          const model =
            (primary
              ? storedTaskModel(plain.taskModels, task, primary) ||
                (creds[primary].from === "org" ? plain[primary]?.textModel : null) ||
                defaultModelForProvider(primary)
              : null) ?? null;
          return [
            task,
            {
              priorityOrder: order,
              activeProvider: available[0] ?? null,
              activeModel: model,
              hasConfiguredKey: available.length > 0,
            },
          ];
        }),
      );
      return {
        providers: summary.providers,
        freeOnlyProviders: summary.freeOnlyProviders,
        taskRouting,
        availableAssistantModels: active,
        settingsUrl: "/settings/ai",
        studioUrl: "/settings/ai/studio",
      };
    }

    case "list_projects": {
      if (!caller.orgId) return { projects: [] };
      const projects = await trpc.project.list({ organizationId: caller.orgId });
      return { projects: projects.map((p: { id: string; name: string; createdAt?: string }) => ({ id: p.id, name: p.name })) };
    }

    case "list_interviews": {
      if (!caller.orgId) return { interviews: [] };
      const res = await trpc.interview.list({
        organizationId: caller.orgId,
        projectId: typeof args.projectId === "string" ? args.projectId : undefined,
        search: typeof args.search === "string" ? args.search : undefined,
        limit: typeof args.limit === "number" ? args.limit : 20,
      });
      const items = Array.isArray(res) ? res : (res as { items?: unknown[] })?.items ?? [];
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        interviews: items.slice(0, 30).map((i: any) => ({
          id: i.id,
          title: i.title,
          mode: i.mode,
          projectId: i.projectId,
          isActive: i.isActive,
          url: `/interviews/${i.id}/edit`,
        })),
      };
    }

    case "get_interview": {
      const iv = await trpc.interview.getById({ id: String(args.interviewId) });
      return {
        id: iv.id,
        title: iv.title,
        description: iv.description,
        mode: iv.mode,
        language: iv.language,
        timeLimitMinutes: iv.timeLimitMinutes,
        sessionCount: iv._count?.sessions ?? 0,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        questions: (iv.questions ?? []).map((q: any) => ({ id: q.id, order: q.order, text: q.text, type: q.type })),
        url: `/interviews/${iv.id}/edit`,
      };
    }

    case "list_batches": {
      const projectId =
        typeof args.projectId === "string"
          ? args.projectId
          : caller.projectIds[0];
      if (!projectId) return { batches: [] };
      const batches = await trpc.batch.list({ projectId });
      const limit = typeof args.limit === "number" ? args.limit : 20;
      return {
        batches: batches.slice(0, limit).map((b) => ({
          id: b.id,
          name: b.name,
          roleDescription: b.roleDescription,
          counts: b.counts,
          invited: b.invited,
          url: `/batches/${b.id}`,
        })),
      };
    }

    case "get_batch": {
      const detail = await trpc.batch.getById({ id: String(args.batchId) });
      return {
        id: detail.id,
        name: detail.name,
        candidateCount: detail.candidates.length,
        counts: detail.counts,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        candidates: detail.candidates.slice(0, 30).map((c: any) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          status: c.session?.status ?? "NOT_STARTED",
          sessionId: c.session?.id ?? null,
        })),
        url: `/batches/${detail.id}`,
      };
    }

    case "list_sessions": {
      if (typeof args.interviewId === "string") {
        const res = await trpc.session.listByInterview({
          interviewId: args.interviewId,
          limit: typeof args.limit === "number" ? args.limit : 20,
        });
        return { sessions: res };
      }
      const res = await trpc.session.listAll({
        limit: typeof args.limit === "number" ? args.limit : 20,
      });
      const list = Array.isArray(res) ? res : (res as { sessions?: unknown[] })?.sessions ?? [];
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sessions: list.slice(0, 25).map((s: any) => ({
          id: s.id,
          status: s.status,
          participantName: s.participantName,
          interviewTitle: s.interview?.title ?? null,
          completedAt: s.completedAt,
          url: s.interviewId ? `/interviews/${s.interviewId}/edit/sessions?session=${s.id}` : "/sessions",
        })),
      };
    }

    case "get_session_results": {
      const summary = await trpc.analysis.getSessionSummary({ sessionId: String(args.sessionId) });
      return {
        sessionId: String(args.sessionId),
        status: summary.status,
        participantName: summary.participantName,
        summary: summary.summary,
        sentiment: summary.sentiment,
        themes: summary.themes,
        insights: summary.insights,
        questionCount: summary.interviewQuestions?.length ?? 0,
        ...(args.includeTranscript
          ? {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              messages: (summary.messages ?? []).slice(0, 80).map((m: any) => ({
                role: m.role,
                content: m.content,
              })),
            }
          : {}),
      };
    }

    case "list_candidates": {
      if (!caller.projectIds.length) return { candidates: [] };
      let ivIds: string[] = [];
      if (typeof args.interviewId === "string") {
        const { data: iv } = await supabaseAdmin
          .from("interviews")
          .select("id, projectId")
          .eq("id", args.interviewId)
          .maybeSingle();
        if (!iv || !caller.projectIds.includes(String(iv.projectId))) {
          throw new Error("Interview is not accessible.");
        }
        ivIds = [String(iv.id)];
      } else {
        const { data: ivs } = await supabaseAdmin
          .from("interviews")
          .select("id")
          .in("projectId", caller.projectIds)
          .limit(200);
        ivIds = (ivs ?? []).map((x: { id: string }) => x.id);
      }
      if (!ivIds.length) return { candidates: [] };
      let q = supabaseAdmin
        .from("candidates")
        .select("id, name, email, phone, interviewId, batchId, decisionStatus, sessionId, createdAt")
        .in("interviewId", ivIds)
        .order("createdAt", { ascending: false })
        .limit(typeof args.limit === "number" ? args.limit : 25);
      if (typeof args.query === "string" && args.query.trim()) {
        const like = `%${args.query.trim()}%`;
        q = q.or(`name.ilike.${like},email.ilike.${like}`);
      }
      const { data } = await q;
      return { candidates: data ?? [] };
    }

    case "list_round_two": {
      const projectId = caller.projectIds[0];
      if (!projectId) return { rounds: [] };
      const rounds = await trpc.roundTwo.list({ projectId });
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const status = typeof args.status === "string" ? args.status : undefined;
      return {
        rounds: rounds
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .filter((r: any) => !status || r.status === status)
          .slice(0, limit)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((r: any) => ({
            id: r.id,
            title: r.title,
            status: r.status,
            scheduledAt: r.scheduledAt,
            candidateName: r.candidate?.name ?? null,
            url: `/round-two/${r.id}`,
          })),
      };
    }

    case "get_ai_usage": {
      if (!caller.orgId) return { usage: null };
      const period = typeof args.days === "number" && args.days <= 7 ? "last7" : "last30";
      const usage = await trpc.aiSettings.usageDashboard({ organizationId: caller.orgId, period });
      return { usage };
    }

    // ── Org Write Tools (Only called post-Confirmation Card) ─────────────────
    case "create_batch_from_cvs": {
      const projectId = String(args.projectId);
      const interviewId = String(args.interviewId);
      const batchName = String(args.batchName);
      const cvList = args.candidates as Array<{
        name: string;
        email?: string | null;
        phone?: string | null;
        skills?: string[];
        notes?: string | null;
      }>;

      const access = await verifyProjectAccess(supabaseAdmin, projectId, caller.userId, { write: true });
      if (!(await hasProjectAccess(supabaseAdmin, projectId, caller.userId))) {
        throw new Error("Project access denied.");
      }
      const { data: interviewRow } = await supabaseAdmin
        .from("interviews")
        .select("id, projectId")
        .eq("id", interviewId)
        .maybeSingle();
      if (!interviewRow || String(interviewRow.projectId) !== projectId) {
        throw new Error("Selected interview does not belong to the chosen project.");
      }

      const batch = await trpc.batch.create({
        projectId,
        name: batchName,
        settings: {
          roleDescription: `AI-created batch: ${batchName}`,
          durationMinutes: 20,
          language: "en",
          interviewType: "technical",
          chatEnabled: true,
          voiceEnabled: true,
          videoEnabled: true,
          aiTone: "FRIENDLY",
          aiGender: "FEMALE",
          followUpDepth: "MODERATE",
          antiCheatingEnabled: false,
          headMovementDetectionEnabled: false,
        },
      });

      const created: Array<{ id: string; name: string; email: string | null; inviteToken: string }> = [];
      for (const c of cvList) {
        const inviteToken = nanoid(12);
        const { data: row, error } = await supabaseAdmin
          .from("candidates")
          .insert({
            interviewId,
            batchId: batch.id,
            name: c.name,
            email: c.email || null,
            phone: c.phone || null,
            skills: Array.isArray(c.skills) ? c.skills.slice(0, 40) : [],
            notes: c.notes || null,
            tailorInterview: true,
            inviteToken,
          })
          .select("id, name, email, inviteToken, skills, notes")
          .single();
        if (error || !row) {
          throw new Error(error?.message || `Failed to create candidate ${c.name}`);
        }
        created.push(row as (typeof created)[number]);
      }

      await tailorCandidates(supabaseAdmin, access.organizationId, interviewId, created).catch(() => undefined);

      let invitesResult: unknown = null;
      if (args.sendInvites && created.length) {
        invitesResult = await trpc.batch
          .sendInvites({
            batchId: batch.id,
            channels: { email: true, whatsapp: false },
            candidateIds: created.map((c) => c.id),
          })
          .catch((e) => ({ warning: e instanceof Error ? e.message : String(e) }));
      }

      return {
        batchId: batch.id,
        batchName: batch.name,
        createdCount: created.length,
        candidates: created.map((c) => ({ id: c.id, name: c.name, email: c.email })),
        invitesResult,
        url: `/batches/${batch.id}`,
      };
    }

    case "create_batch": {
      const created = await trpc.batch.create({
        projectId: String(args.projectId),
        name: String(args.name),
        settings: {
          roleDescription: String(args.description || args.name),
          durationMinutes: 20,
          language: "en",
          interviewType: "technical",
          chatEnabled: true,
          voiceEnabled: true,
          videoEnabled: true,
          aiTone: "FRIENDLY",
          aiGender: "FEMALE",
          followUpDepth: "MODERATE",
          antiCheatingEnabled: false,
          headMovementDetectionEnabled: false,
        },
      });
      return { ...created, url: `/batches/${created.id}` };
    }

    case "send_batch_invites": {
      const channelsArr = (args.channels as Array<"email" | "whatsapp"> | undefined) ?? ["email"];
      const res = await trpc.batch.sendInvites({
        batchId: String(args.batchId),
        channels: { email: channelsArr.includes("email"), whatsapp: channelsArr.includes("whatsapp") },
        candidateIds: Array.isArray(args.candidateIds) ? (args.candidateIds as string[]) : undefined,
      });
      return { results: res, url: `/batches/${String(args.batchId)}` };
    }

    case "create_interview": {
      const mode = String(args.mode ?? "VOICE");
      const iv = await trpc.interview.create({
        projectId: String(args.projectId),
        title: String(args.title),
        jobRole: typeof args.jobRole === "string" ? args.jobRole : undefined,
        description: typeof args.description === "string" ? args.description : undefined,
        chatEnabled: true,
        voiceEnabled: mode === "VOICE" || mode === "HYBRID",
        timeLimitMinutes: typeof args.durationMinutes === "number" ? args.durationMinutes : 20,
      });
      const qs = (args.questions as Array<{ text: string; type?: string }> | undefined) ?? [];
      for (let i = 0; i < qs.length; i++) {
        await trpc.question.create({
          interviewId: iv.id,
          order: i + 1,
          text: qs[i].text,
          type: (qs[i].type as "OPEN_ENDED" | "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "CODING") ?? "OPEN_ENDED",
        });
      }
      return { id: iv.id, title: iv.title, questionCount: qs.length, url: `/interviews/${iv.id}/edit` };
    }

    case "create_candidate": {
      const c = await trpc.candidate.create({
        interviewId: String(args.interviewId),
        name: String(args.name),
        email: typeof args.email === "string" ? args.email : undefined,
        phone: typeof args.phone === "string" ? args.phone : undefined,
        notes: typeof args.notes === "string" ? args.notes : undefined,
      });
      return { id: c.id, name: c.name, url: `/interviews/${String(args.interviewId)}/edit/sessions` };
    }

    case "set_session_decision": {
      const res = await trpc.session.setMediaReview({
        sessionId: String(args.sessionId),
        action: args.decision as "approved" | "declined" | "set_aside",
        rejectReason: typeof args.remark === "string" ? args.remark : undefined,
      });
      return { ok: true, result: res };
    }

    case "create_round_two_draft": {
      const r2 = await trpc.roundTwo.createDraft({
        candidateId: String(args.candidateId),
        sessionId: typeof args.sourceSessionId === "string" ? args.sourceSessionId : undefined,
      });
      return { id: r2.id, url: `/round-two/${r2.id}` };
    }

    // ── Platform Admin Read & Write Tools ────────────────────────────────────
    case "admin_overview_stats": {
      const overview = await trpc.platform.overview();
      return { overview, url: "/admin" };
    }

    case "admin_list_orgs": {
      const orgs = await trpc.platform.listOrganizations({
        query: typeof args.query === "string" ? args.query : undefined,
        limit: typeof args.limit === "number" ? args.limit : 25,
      });
      return { orgs };
    }

    case "admin_error_logs": {
      const to = new Date().toISOString();
      const from = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
      const report = await trpc.errorLogs.report({
        from,
        to,
        status: args.status as "open" | "acknowledged" | "resolved" | undefined,
        page: 0,
        pageSize: typeof args.limit === "number" ? Math.max(10, args.limit) : 25,
      });
      return { report, url: "/admin/error-logs" };
    }

    case "admin_bug_buckets": {
      const buckets = await trpc.bugTriage.bucketsList({
        limit: typeof args.limit === "number" ? args.limit : 25,
      });
      return { buckets, url: "/admin/ai" };
    }

    case "admin_set_error_group_status": {
      const saved = await trpc.errorLogs.setGroupStatus({
        signature: String(args.signature),
        status: args.status as "open" | "acknowledged" | "resolved",
        note: typeof args.note === "string" ? args.note : null,
      });
      return { saved, url: "/admin/error-logs" };
    }

    case "admin_set_org_status": {
      const updated = await trpc.platform.setOrganizationStatus({
        id: String(args.organizationId),
        status: args.status as "ACTIVE" | "SUSPENDED",
      });
      return { updated, url: `/admin/organizations/${String(args.organizationId)}` };
    }

    default:
      throw new Error(`No handler registered for tool "${toolName}".`);
  }
}
