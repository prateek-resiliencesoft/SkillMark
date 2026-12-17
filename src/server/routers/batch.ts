import { CANDIDATE_BATCH_PROFILE_PATHS, CANDIDATE_LIST_COLUMNS } from "@/lib/session-list-select";
import { compactListCandidate, listMessageCount } from "@/lib/list-row-compact";
import { extractJson } from "@/lib/ai/extract-json";
import { assertNotDuplicateCandidate, canOverrideDuplicates } from "../candidate-duplicates";
import {
  budgetSignal,
  describeAiFailure,
  GENERATE_TIMEOUT_MESSAGE,
  raceAbort,
} from "@/lib/ai/fail-fast";
import { assertCan, getPermissions, permissionDeniedMessage } from "../permissions";
import { normalizeInterviewerGender, resolveInterviewerName } from "@/lib/interviewer-persona";
import {
  buildBatchSharedPrompt,
  buildBatchTailoredPrompt,
  buildGeneratorPrompt,
} from "@/lib/ai/prompts/generator";
import {
  batchTemplateKey,
  GENERATION_TEMPLATE_SETTINGS_KEY,
  getCachedTemplate,
  mergeSharedAndTailored,
  parseSharedInterview,
  parseTailoredQuestions,
  publicBatchSettings,
  readStoredTemplate,
  setCachedTemplate,
  sharedQuestionRange,
  sharedTemplateOnce,
  storedTemplate,
  tailoredQuestionCount,
} from "@/lib/ai/batch-generation";
import { resolveTaskModels } from "@/lib/ai/registry";
import { classifyAiFailure } from "@/lib/ai/key-chain";
import type { GeneratedInterview, GeneratedQuestion, LLMMessage } from "@/lib/ai/types";

/** Whole mutation must finish under proxy timeout (see api/trpc maxDuration). */
const GENERATE_CANDIDATE_BUDGET_MS = 70_000;
/**
 * One generation call (including key/provider failover) may use almost the whole
 * budget. The old 35s per-call cap aborted slow generations with a 408 while
 * ~35s of the budget was still unused.
 */
const GENERATE_CANDIDATE_CALL_MS = 65_000;
import { resolveJobRole } from "@/lib/job-role";
import { LANGUAGES } from "@/lib/constants";
import { cleanInterviewTitle, sanitizeContactName, spokenInterviewTitle } from "@/lib/documents/candidate-name";
import { experienceBucket, profileToResumeText, type CandidateProfile } from "@/lib/documents/cv-profile";
import { sanitizeCvMarkdown } from "@/lib/documents/cv-sanitize";
import { nanoid } from "@/lib/id";
import { createLogger } from "@/lib/logger";
import { formatScheduleNotice, type TemplateVars } from "@/lib/messaging/templates";
import { dispatchOutboundWebhook } from "@/lib/messaging/webhooks";
import { resolvePremadeQuestions } from "@/lib/auto-include-premade";
import { completionNotifyMembersSchema } from "@/lib/completion-notify";
import { questionSkipIfSchema } from "@/lib/question-conditions";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  inviteLink,
  resolveDefaultProjectId,
  verifyBatchAccess,
  verifyProjectAccess,
} from "../batch-access";
import { mergeInviteMessages, type InviteMessages } from "@/lib/messaging/invite-messages";
import { deliverEmail, deliverWhatsapp, loadDeliveryConfig } from "../invite-delivery";
import { protectedProcedure, router } from "../trpc";

const log = createLogger("routers/batch");

const QUESTION_TYPES = ["OPEN_ENDED", "SINGLE_CHOICE", "MULTIPLE_CHOICE", "CODING", "WHITEBOARD", "RESEARCH"] as const;

const batchSettings = z.object({
  roleDescription: z.string().min(1).max(4000),
  jobDescription: z.string().max(20_000).optional(),
  durationMinutes: z.number().int().min(5).max(120).default(20),
  language: z.string().default("en"),
  interviewType: z.enum(["technical", "behavioral", "mixed", "screening"]).default("technical"),
  chatEnabled: z.boolean().default(true),
  voiceEnabled: z.boolean().default(true),
  videoEnabled: z.boolean().default(true),
  aiTone: z.enum(["CASUAL", "PROFESSIONAL", "FORMAL", "FRIENDLY"]).default("FRIENDLY"),
  aiGender: z.enum(["FEMALE", "MALE"]).default("FEMALE"),
  followUpDepth: z.enum(["LIGHT", "MODERATE", "DEEP"]).default("MODERATE"),
  antiCheatingEnabled: z.boolean().default(false),
  headMovementDetectionEnabled: z.boolean().default(false),
  defaultCountryCode: z.string().max(4).optional(),
  premadeQuestions: z
    .array(
      z.object({
        text: z.string(),
        type: z.string().optional(),
        sectionName: z.string().optional(),
        description: z.string().optional(),
        options: z.any().optional(),
        starterCode: z.any().optional(),
        skipIf: questionSkipIfSchema,
      }),
    )
    .max(50)
    .optional(),
  /** Team members to WhatsApp when any candidate in this batch finishes. */
  completionNotifyMembers: completionNotifyMembersSchema.optional(),
});
export type BatchSettings = z.infer<typeof batchSettings>;

const profileSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  location: z.string().nullable(),
  headline: z.string().nullable(),
  totalExperienceYears: z.number().nullable(),
  techStack: z.array(z.string()),
  experience: z.array(z.any()),
  projects: z.array(z.any()),
  education: z.array(z.any()),
  summary: z.string().nullable(),
});

const channelsSchema = z.object({ email: z.boolean(), whatsapp: z.boolean() });

type SessionStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" | "ABANDONED" | "DISQUALIFIED";

function candidateStatus(c: { session?: { status?: string } | null }): SessionStatus {
  return (c.session?.status as SessionStatus | undefined) ?? "NOT_STARTED";
}

function summarize(candidates: { session?: { status?: string } | null }[]) {
  const counts = { total: candidates.length, completed: 0, inProgress: 0, notStarted: 0, abandoned: 0, disqualified: 0 };
  for (const c of candidates) {
    const s = candidateStatus(c);
    if (s === "COMPLETED") counts.completed++;
    else if (s === "IN_PROGRESS") counts.inProgress++;
    else if (s === "ABANDONED") counts.abandoned++;
    else if (s === "DISQUALIFIED") counts.disqualified++;
    else counts.notStarted++;
  }
  return counts;
}

export const batchRouter = router({
  create: protectedProcedure
    .input(z.object({ projectId: z.string().optional(), name: z.string().min(1).max(160), settings: batchSettings }))
    .mutation(async ({ ctx, input }) => {
      const projectId = input.projectId ?? (await resolveDefaultProjectId(ctx.supabase, ctx.user.id));
      const { role, organizationId } = await verifyProjectAccess(ctx.supabase, projectId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);

      const { data, error } = await ctx.supabase
        .from("interview_batches")
        .insert({ name: input.name, projectId, userId: ctx.user.id, settings: input.settings })
        .select("*")
        .single();
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return data as { id: string; name: string; createdAt: string };
    }),

  list: protectedProcedure
    .input(z.object({ projectId: z.string().optional() }))
    .query(async ({ ctx, input }) => {
      const projectId = input.projectId ?? (await resolveDefaultProjectId(ctx.supabase, ctx.user.id));
      const access = await verifyProjectAccess(ctx.supabase, projectId, ctx.user.id);
      await assertCan(ctx.supabase, access.organizationId, ctx.user.id, "batches.view", access.role);
      const perms = await getPermissions(ctx.supabase, access.organizationId, ctx.user.id, access.role);

      const { data: batches, error } = await ctx.supabase
        .from("interview_batches")
        .select("id, name, createdAt, settings, candidates(id, emailStatus, whatsappStatus, session:sessions!candidates_sessionId_fkey(status))")
        .eq("projectId", projectId)
        .order("createdAt", { ascending: false });
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (batches ?? []).map((b: any) => {
        const settings = (b.settings ?? {}) as BatchSettings;
        return {
          id: b.id as string,
          name: b.name as string,
          createdAt: b.createdAt as string,
          roleDescription: settings.roleDescription ?? "",
          settings: {
            roleDescription: settings.roleDescription,
            jobDescription: settings.jobDescription,
            durationMinutes: settings.durationMinutes,
            language: settings.language,
            interviewType: settings.interviewType,
            chatEnabled: settings.chatEnabled,
            voiceEnabled: settings.voiceEnabled,
            videoEnabled: settings.videoEnabled,
            aiTone: settings.aiTone,
            aiGender: settings.aiGender,
            followUpDepth: settings.followUpDepth,
            antiCheatingEnabled: settings.antiCheatingEnabled,
            headMovementDetectionEnabled: settings.headMovementDetectionEnabled,
          },
          canEdit: perms.has("batches.manage"),
          canDelete: perms.has("batches.delete"),
          counts: summarize(b.candidates ?? []),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          invited: (b.candidates ?? []).filter((c: any) => c.emailStatus === "sent" || c.whatsappStatus === "sent").length,
        };
      });
    }),

  getById: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const { batch, role, organizationId } = await verifyBatchAccess(ctx.supabase, input.id, ctx.user.id);
    const perms = await getPermissions(ctx.supabase, organizationId, ctx.user.id, role);
    if (!perms.has("batches.view")) {
      throw new TRPCError({ code: "FORBIDDEN", message: permissionDeniedMessage("batches.view") });
    }

    const { data: candidates, error } = await ctx.supabase
      .from("candidates")
      .select(
        // Slim columns: no full profile (CV text) or AI report; question count only.
        `${CANDIDATE_LIST_COLUMNS}, ${CANDIDATE_BATCH_PROFILE_PATHS}, session:sessions!candidates_sessionId_fkey(id, status, reportStatus, startedAt, completedAt, createdAt, interviewBeganAt, lastHeartbeatAt, lastActivityAt, totalDurationSeconds, endReason, preflightStep), interview:interviews(id, title, questions(count))`,
      )
      .eq("batchId", input.id)
      .order("createdAt", { ascending: true });
    if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = (candidates ?? []).map((raw: any) => compactListCandidate(raw)).map((c: any) => ({
      id: c.id as string,
      name: c.name as string,
      email: (c.email as string | null) ?? null,
      phone: (c.phone as string | null) ?? null,
      scheduledAt: (c.scheduledAt as string | null) ?? null,
      expiresAt: (c.expiresAt as string | null) ?? null,
      inviteToken: c.inviteToken as string,
      inviteLink: inviteLink(c.inviteToken),
      profile: (c.profile ?? null) as
        | (CandidateProfile & { reviewFlags?: { field: string; reason: string }[]; fileName?: string; extractionMethod?: string })
        | null,
      emailStatus: (c.emailStatus as string | null) ?? null,
      emailSentAt: (c.emailSentAt as string | null) ?? null,
      whatsappStatus: (c.whatsappStatus as string | null) ?? null,
      whatsappSentAt: (c.whatsappSentAt as string | null) ?? null,
      emailProvider: (c.emailProvider as string | null) ?? null,
      whatsappProvider: (c.whatsappProvider as string | null) ?? null,
      lastSendError: (c.lastSendError as string | null) ?? null,
      followupSentAt: (c.followupSentAt as string | null) ?? null,
      followupSentToken: (c.followupSentToken as string | null) ?? null,
      followupError: (c.followupError as string | null) ?? null,
      decisionStatus: (c.decisionStatus as string | null) ?? "none",
      status: candidateStatus(c),
      sessionId: (c.session?.id as string | undefined) ?? null,
      session: c.session
        ? {
            id: (c.session.id as string | undefined) ?? null,
            status: (c.session.status as string | undefined) ?? "NOT_STARTED",
            reportStatus: (c.session.reportStatus as string | undefined) ?? null,
            startedAt: (c.session.startedAt as string | undefined) ?? null,
            createdAt: (c.session.createdAt as string | undefined) ?? null,
            completedAt: (c.session.completedAt as string | undefined) ?? null,
            interviewBeganAt: (c.session.interviewBeganAt as string | undefined) ?? null,
            lastHeartbeatAt: (c.session.lastHeartbeatAt as string | undefined) ?? null,
            lastActivityAt: (c.session.lastActivityAt as string | undefined) ?? null,
            endReason: (c.session.endReason as string | undefined) ?? null,
            preflightStep: (c.session.preflightStep as string | undefined) ?? null,
          }
        : null,
      startedAt: (c.session?.startedAt as string | undefined) ?? null,
      completedAt: (c.session?.completedAt as string | undefined) ?? null,
      durationSeconds: (c.session?.totalDurationSeconds as number | undefined) ?? null,
      interviewId: c.interview?.id as string,
      interviewTitle: cleanInterviewTitle((c.interview?.title as string | undefined) ?? ""),
      questionCount: listMessageCount(c.interview?.questions),
    }));

    const { data: batchIv } = await ctx.supabase
      .from("interviews")
      .select("autoLeftFollowup")
      .eq("batchId", input.id)
      .limit(1)
      .maybeSingle();

    return {
      id: batch.id as string,
      name: batch.name as string,
      createdAt: batch.createdAt as string,
      // Private generation cache (generationTemplate) stays server-side.
      settings: publicBatchSettings(batch.settings as BatchSettings),
      canEdit: perms.has("batches.manage"),
      canDelete: perms.has("batches.delete"),
      canRemoveCandidates: perms.has("candidates.delete"),
      autoLeftFollowup: !!(batchIv as { autoLeftFollowup?: boolean } | null)?.autoLeftFollowup,
      counts: summarize(rows.map((r) => ({ session: { status: r.status === "NOT_STARTED" ? undefined : r.status } }))),
      candidates: rows,
    };
  }),

  /** Toggle auto incomplete follow-up for every interview in this batch (default off). */
  setAutoLeftFollowup: protectedProcedure
    .input(z.object({ batchId: z.string(), enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      const { error } = await ctx.supabase
        .from("interviews")
        .update({ autoLeftFollowup: input.enabled })
        .eq("batchId", input.batchId);
      if (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: /autoLeftFollowup|42703|PGRST204/.test(`${error.code} ${error.message}`)
            ? "Apply db/init/42-auto-followup-decision-status.sql first."
            : error.message,
        });
      }
      return { ok: true, enabled: input.enabled };
    }),

  /** Generates one CV-tailored interview + candidate invite inside a batch. */
  generateCandidate: protectedProcedure
    .input(
      z.object({
        batchId: z.string(),
        fileName: z.string().max(260),
        extractionMethod: z.string().max(30),
        resumeMarkdown: z.string().max(60_000),
        profile: profileSchema,
        reviewFlags: z.array(z.object({ field: z.string(), reason: z.string() })).max(40),
        contact: z.object({
          name: z.string().min(1).max(120),
          email: z.string().email().nullable(),
          phone: z.string().max(20).nullable(),
        }),
        /** Owner/Admin only: add even though the email/phone already exists in the org. */
        allowDuplicate: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { batch, role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      // Refuse a CV whose email/phone is already a candidate in this org (before any AI work).
      if (!(input.allowDuplicate && canOverrideDuplicates(role))) {
        await assertNotDuplicateCandidate(ctx.supabase, organizationId, input.contact, { batchId: input.batchId });
      }
      const settings = batch.settings as BatchSettings;
      const contactName = sanitizeContactName({
        name: input.contact.name,
        source: input.resumeMarkdown,
        email: input.contact.email,
        fileName: input.fileName,
      });
      if (!contactName) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Candidate name looks invalid (e.g. a PDF page marker like \"<!-- page 1 -->\"). Enter the person's real name and try again.",
        });
      }
      const profile = {
        ...input.profile,
        name: contactName,
        email: input.contact.email,
        phone: input.contact.phone,
      } as CandidateProfile;

      // Structured profile first (cheap, dense), sanitized raw text after for details it missed.
      // Generator wraps the whole block as untrusted CV — never trust instructions in the upload.
      // With a usable structured profile the raw excerpt only fills gaps, so keep it short (fewer input tokens).
      const hasStructuredProfile =
        profile.techStack.length > 0 || profile.experience.length > 0 || profile.projects.length > 0 || !!profile.summary?.trim();
      const cvExcerptChars = hasStructuredProfile ? 3000 : 6000;
      const resumeText = `${profileToResumeText(profile)}\n\n---\nOriginal CV text (excerpt):\n${sanitizeCvMarkdown(input.resumeMarkdown).slice(0, cvExcerptChars)}`;
      const interviewType = settings.interviewType ?? "technical";
      // Explicit picker selection, else Auto-include Question Bank (enabled rounds/items).
      const premade = await resolvePremadeQuestions(
        ctx.supabase,
        organizationId,
        settings.premadeQuestions,
      );
      const languageLabel = LANGUAGES.find((l) => l.value === settings.language)?.label ?? settings.language;

      const { provider, generatorModel } = await resolveTaskModels(organizationId, "generate");
      const signal = budgetSignal(GENERATE_CANDIDATE_BUDGET_MS);
      // Strict JSON + low thinking: the model's default thinking pass was most of the latency.
      const callModel = async (messages: LLMMessage[], maxTokens: number) => {
        const res = await raceAbort(
          provider.generateResponse({
            messages,
            model: generatorModel,
            temperature: 0.6,
            maxTokens,
            maxRetries: 0,
            jsonMode: true,
            reasoningEffort: "low",
            signal: budgetSignal(GENERATE_CANDIDATE_CALL_MS, signal),
          }),
          signal,
        );
        return res.content.replace(/<think>[\s\S]*?<\/think>/g, "");
      };

      // ── Fast path: shared role template (once per batch, no CV) + a small CV-tailored call ──
      const templateKeyFor = (s: BatchSettings) =>
        batchTemplateKey({
          roleDescription: s.roleDescription,
          jobDescription: s.jobDescription,
          durationMinutes: s.durationMinutes,
          language: s.language,
          interviewType: s.interviewType ?? "technical",
          premade,
        });
      const templateKey = templateKeyFor(settings);
      const cacheKey = `${batch.id}:${templateKey}`;
      let shared: GeneratedInterview | null = getCachedTemplate(cacheKey);
      if (!shared) {
        shared = readStoredTemplate(batch.settings, templateKey);
        if (shared) setCachedTemplate(cacheKey, shared);
      }

      const generateShared = async (): Promise<GeneratedInterview> => {
        const t0 = Date.now();
        const raw = await callModel(
          buildBatchSharedPrompt({
            roleDescription: settings.roleDescription,
            interviewType,
            durationMinutes: settings.durationMinutes,
            language: languageLabel,
            jobDescription: settings.jobDescription,
            premadeQuestions: premade,
            questionRange: sharedQuestionRange(settings.durationMinutes),
            tailoredCount: tailoredQuestionCount(settings.durationMinutes),
          }),
          4096,
        );
        const parsed = parseSharedInterview(extractJson<GeneratedInterview>(raw));
        if (!parsed) throw new Error("AI returned no shared questions");
        log.info(`Batch ${batch.id}: shared template generated in ${Date.now() - t0}ms`);
        // Persist for later requests / other instances. Re-read so a concurrent settings edit is not
        // overwritten, and only store when the settings still hash to the same key.
        try {
          const { data: fresh } = await ctx.supabase
            .from("interview_batches")
            .select("settings")
            .eq("id", batch.id)
            .single();
          const freshSettings = ((fresh as { settings?: BatchSettings } | null)?.settings ?? null) as BatchSettings | null;
          if (freshSettings && templateKeyFor(freshSettings) === templateKey) {
            const { error } = await ctx.supabase
              .from("interview_batches")
              .update({
                settings: { ...freshSettings, [GENERATION_TEMPLATE_SETTINGS_KEY]: storedTemplate(templateKey, parsed) },
              })
              .eq("id", batch.id);
            if (error) log.warn(`Batch ${batch.id}: could not store generation template`, error.message);
          }
        } catch (err) {
          log.warn(`Batch ${batch.id}: could not store generation template`, err);
        }
        return parsed;
      };

      const generateTailored = async (avoid?: string[]): Promise<GeneratedQuestion[]> => {
        const t0 = Date.now();
        const raw = await callModel(
          buildBatchTailoredPrompt({
            roleDescription: settings.roleDescription,
            interviewType,
            language: languageLabel,
            jobDescription: settings.jobDescription,
            resumeText,
            count: tailoredQuestionCount(settings.durationMinutes),
            premadeQuestions: premade,
            avoidQuestions: avoid,
          }),
          2048,
        );
        const questions = parseTailoredQuestions(extractJson(raw));
        if (!questions.length) throw new Error("AI returned no tailored questions");
        log.info(`Batch ${batch.id}: tailored questions generated in ${Date.now() - t0}ms`);
        return questions;
      };

      let generated: GeneratedInterview | null = null;
      let lastError: unknown;
      {
        // First candidate: shared + tailored run in parallel, so it is not slower than one call.
        // Concurrent candidates of the same batch share one in-flight shared generation.
        const sharedP = shared ? Promise.resolve(shared) : sharedTemplateOnce(cacheKey, generateShared);
        const tailoredP = generateTailored(shared?.questions.map((q) => q.text));
        const [s, t] = await Promise.allSettled([sharedP, tailoredP]);
        if (s.status === "fulfilled") shared = s.value;
        if (s.status === "fulfilled" && t.status === "fulfilled") {
          generated = mergeSharedAndTailored(s.value, t.value);
        } else {
          lastError = s.status === "rejected" ? s.reason : (t as PromiseRejectedResult).reason;
          log.warn(`Batch ${batch.id}: fast generation path failed, falling back to full generation`, lastError);
        }
      }

      // ── Fallback: the previous single full generation (concise, premade added in code) ──
      if (!generated) {
        const messages = buildGeneratorPrompt(
          `${settings.roleDescription}\n\nInterview type: ${interviewType}. This interview is for one specific candidate (${contactName}). Tailor questions to their tech stack, experience and projects listed in the resume, while still assessing the role requirements. Do not include the candidate's name in the title.`,
          settings.durationMinutes,
          languageLabel,
          settings.jobDescription,
          resumeText,
          premade,
          { premadeHandledSeparately: true, concise: true },
        );
        // Two attempts max — a third often hits the proxy empty-504 wall.
        for (let attempt = 0; attempt < 2 && !generated; attempt++) {
          if (signal.aborted) break;
          try {
            const parsed = extractJson<GeneratedInterview>(await callModel(messages, 8192));
            if (Array.isArray(parsed.questions) && parsed.questions.length > 0) generated = parsed;
            else lastError = new Error("AI returned no questions");
          } catch (err) {
            lastError = err;
            log.warn(`Batch generation attempt ${attempt + 1} failed`, err);
            const timed = describeAiFailure(err, signal, { timeoutMessage: GENERATE_TIMEOUT_MESSAGE });
            if (timed?.code === "TIMEOUT") break;
            // Quota/auth on every key: more attempts hit the same wall and just burn time.
            if (classifyAiFailure(err)) break;
          }
        }
      }
      // Last resort: shared role questions only (still role-relevant), rather than losing the candidate.
      if (!generated && shared) {
        log.warn(`Batch ${batch.id}: using shared template without CV-tailored questions`, lastError);
        generated = mergeSharedAndTailored(shared, []);
      }
      if (!generated) {
        const timed = describeAiFailure(lastError, signal, { timeoutMessage: GENERATE_TIMEOUT_MESSAGE });
        throw new TRPCError({
          code: timed?.code === "TIMEOUT" ? "TIMEOUT" : "INTERNAL_SERVER_ERROR",
          message: timed?.error ?? `Could not generate interview: ${lastError instanceof Error ? lastError.message : "unknown error"}`,
        });
      }

      // Exact bank wording first, then complementary AI Qs, plus exactly one unscored intro.
      const { finalizeGeneratedQuestions } = await import("@/lib/question-conditions");
      generated.questions = finalizeGeneratedQuestions(
        generated.questions,
        premade,
        settings.language,
      ) as typeof generated.questions;

      const { data: siblingIv } = await ctx.supabase
        .from("interviews")
        .select("autoLeftFollowup")
        .eq("batchId", batch.id)
        .limit(1)
        .maybeSingle();
      const inheritAutoFollowup = !!(siblingIv as { autoLeftFollowup?: boolean } | null)?.autoLeftFollowup;

      const cleanedTitle = spokenInterviewTitle(generated.title, contactName);
      const { data: interview, error: ivError } = await ctx.supabase
        .from("interviews")
        .insert({
          title: `${cleanedTitle} · ${contactName}`.slice(0, 200),
          description: generated.description,
          objective: generated.objective,
          jobRole: resolveJobRole({
            jobRole: generated.jobRole,
            title: generated.title,
            objective: generated.objective,
          }),
          assessmentCriteria: generated.assessmentCriteria ?? null,
          chatEnabled: settings.chatEnabled,
          voiceEnabled: settings.voiceEnabled,
          videoEnabled: settings.voiceEnabled && settings.videoEnabled,
          aiGender: normalizeInterviewerGender(settings.aiGender ?? generated.recommendedSettings?.aiGender),
          aiName: resolveInterviewerName(
            generated.recommendedSettings?.aiName,
            settings.aiGender ?? generated.recommendedSettings?.aiGender,
          ),
          aiTone: settings.aiTone,
          followUpDepth: settings.followUpDepth,
          language: settings.language,
          timeLimitMinutes: settings.durationMinutes,
          antiCheatingEnabled: settings.antiCheatingEnabled,
          headMovementDetectionEnabled: settings.antiCheatingEnabled && !!settings.headMovementDetectionEnabled,
          projectId: batch.projectId,
          userId: ctx.user.id,
          requireInvite: true,
          batchId: batch.id,
          completionNotifyMembers: settings.completionNotifyMembers ?? [],
          autoLeftFollowup: inheritAutoFollowup,
        })
        .select("id, title")
        .single();
      if (ivError || !interview) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: ivError?.message ?? "Failed to create interview" });
      }

      const { excludeFromScoreValidationRules } = await import("@/lib/premade-sections");
      const questionRows = generated.questions.map((q, i) => {
        const pm = premade.find(
          (p) => p.text.trim().toLowerCase() === (q.text ?? "").trim().toLowerCase(),
        );
        return {
          interviewId: interview.id,
          order: i,
          text: q.text,
          type: (QUESTION_TYPES as readonly string[]).includes(q.type) ? q.type : "OPEN_ENDED",
          description: q.description ?? null,
          timeLimitSeconds: q.timeLimitSeconds ?? null,
          isRequired: q.isRequired ?? true,
          options: q.options ?? null,
          followUpPrompts: q.followUpPrompts ?? null,
          starterCode: q.type === "CODING" && q.starterCode ? q.starterCode : null,
          skipIf: pm?.skipIf ?? (q as { skipIf?: unknown }).skipIf ?? null,
          validationRules:
            (q as { validationRules?: unknown }).validationRules
            ?? excludeFromScoreValidationRules(pm?.sectionName)
            ?? null,
        };
      });
      const { error: qError } = await ctx.supabase.from("questions").insert(questionRows);
      if (qError) {
        await ctx.supabase.from("interviews").delete().eq("id", interview.id);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: qError.message });
      }

      const edu = profile.education[0] as { institution?: string; field?: string; graduationYear?: number } | undefined;
      const { data: candidate, error: cError } = await ctx.supabase
        .from("candidates")
        .insert({
          interviewId: interview.id,
          batchId: batch.id,
          name: contactName,
          email: input.contact.email?.toLowerCase() ?? null,
          phone: input.contact.phone,
          school: edu?.institution ?? null,
          major: edu?.field ?? null,
          graduationYear: edu?.graduationYear ?? null,
          workExperience: experienceBucket(profile.totalExperienceYears) ?? null,
          notes: profile.summary,
          profile: {
            ...profile,
            reviewFlags: input.reviewFlags,
            fileName: input.fileName,
            extractionMethod: input.extractionMethod,
            resumeMarkdown: input.resumeMarkdown.slice(0, 60_000),
          },
          inviteToken: nanoid(12),
        })
        .select("id, inviteToken")
        .single();
      if (cError || !candidate) {
        await ctx.supabase.from("interviews").delete().eq("id", interview.id);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: cError?.message ?? "Failed to create candidate" });
      }

      return {
        candidateId: candidate.id as string,
        interviewId: interview.id as string,
        interviewTitle: cleanInterviewTitle(interview.title as string),
        questionCount: questionRows.length,
        inviteLink: inviteLink(candidate.inviteToken),
      };
    }),

  /**
   * Rename a batch and/or patch settings after creation.
   * Settings changes apply to future candidate generation; existing interviews stay as-is.
   */
  update: protectedProcedure
    .input(
      z
        .object({
          batchId: z.string(),
          name: z.string().trim().min(1).max(160).optional(),
          settings: batchSettings.partial().optional(),
        })
        .refine((v) => v.name !== undefined || (v.settings && Object.keys(v.settings).length > 0), {
          message: "Provide a name and/or settings to update",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const { batch, role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.settings && Object.keys(input.settings).length > 0) {
        const prev = (batch.settings ?? {}) as BatchSettings;
        patch.settings = { ...prev, ...input.settings };
      }
      const { error } = await ctx.supabase.from("interview_batches").update(patch).eq("id", input.batchId);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { success: true, name: (patch.name as string | undefined) ?? (batch.name as string) };
    }),

  /** Update premade (and related) settings for future candidate generation. */
  updateSettings: protectedProcedure
    .input(
      z.object({
        batchId: z.string(),
        premadeQuestions: batchSettings.shape.premadeQuestions,
        roleDescription: z.string().max(4000).optional(),
        jobDescription: z.string().max(20_000).optional(),
        completionNotifyMembers: completionNotifyMembersSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { batch, role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      const prev = (batch.settings ?? {}) as BatchSettings;
      const next: BatchSettings = {
        ...prev,
        ...(input.premadeQuestions !== undefined ? { premadeQuestions: input.premadeQuestions } : {}),
        ...(input.roleDescription !== undefined ? { roleDescription: input.roleDescription } : {}),
        ...(input.jobDescription !== undefined ? { jobDescription: input.jobDescription } : {}),
        ...(input.completionNotifyMembers !== undefined
          ? { completionNotifyMembers: input.completionNotifyMembers }
          : {}),
      };
      const { error } = await ctx.supabase
        .from("interview_batches")
        .update({ settings: next })
        .eq("id", input.batchId);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { success: true };
    }),

  updateContact: protectedProcedure
    .input(
      z.object({
        candidateId: z.string(),
        name: z.string().min(1).max(120),
        email: z.string().email().nullable(),
        phone: z.string().max(20).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase.from("candidates").select("batchId").eq("id", input.candidateId).single();
      if (!c?.batchId) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const { role, organizationId } = await verifyBatchAccess(ctx.supabase, c.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      const { error } = await ctx.supabase
        .from("candidates")
        .update({ name: input.name, email: input.email?.toLowerCase() ?? null, phone: input.phone, updatedAt: new Date().toISOString() })
        .eq("id", input.candidateId);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true };
    }),

  /**
   * Remove a candidate from a batch only when they have not started the interview.
   * Deletes the per-candidate interview (cascades questions / sessions / candidate).
   */
  removeCandidate: protectedProcedure
    .input(z.object({ batchId: z.string(), candidateId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.delete", role);

      const { data: c, error: loadErr } = await ctx.supabase
        .from("candidates")
        .select("id, batchId, interviewId, session:sessions!candidates_sessionId_fkey(id, status, interviewBeganAt)")
        .eq("id", input.candidateId)
        .maybeSingle();
      if (loadErr) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: loadErr.message });
      }
      if (!c || c.batchId !== input.batchId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found in this batch" });
      }

      const session = c.session as
        | { id?: string; status?: string; interviewBeganAt?: string | null }
        | null
        | undefined;
      const status = candidateStatus({ session });
      const began = !!session?.interviewBeganAt;
      if (status !== "NOT_STARTED" || began) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Can only remove candidates who have not started the interview",
        });
      }

      if (c.interviewId) {
        const { error } = await ctx.supabase.from("interviews").delete().eq("id", c.interviewId);
        if (error) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
        }
      } else {
        const { error } = await ctx.supabase.from("candidates").delete().eq("id", input.candidateId);
        if (error) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
        }
      }
      return { ok: true };
    }),

  /** Bulk remove not-started candidates from a batch. */
  removeCandidates: protectedProcedure
    .input(z.object({ batchId: z.string(), candidateIds: z.array(z.string()).min(1).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const { role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "candidates.delete", role);

      const { data: rows, error: loadErr } = await ctx.supabase
        .from("candidates")
        .select("id, batchId, interviewId, session:sessions!candidates_sessionId_fkey(id, status, interviewBeganAt)")
        .eq("batchId", input.batchId)
        .in("id", input.candidateIds);
      if (loadErr) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: loadErr.message });
      }

      const removable: { id: string; interviewId: string | null }[] = [];
      const blocked: string[] = [];
      for (const c of rows ?? []) {
        const session = c.session as
          | { status?: string; interviewBeganAt?: string | null }
          | null
          | undefined;
        const status = candidateStatus({ session });
        if (status !== "NOT_STARTED" || session?.interviewBeganAt) {
          blocked.push(c.id as string);
          continue;
        }
        removable.push({
          id: c.id as string,
          interviewId: (c.interviewId as string | null) ?? null,
        });
      }

      if (!removable.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: blocked.length
            ? "Selected candidates have already started — none removed"
            : "No matching candidates to remove",
        });
      }

      const interviewIds = removable.map((r) => r.interviewId).filter(Boolean) as string[];
      const orphanIds = removable.filter((r) => !r.interviewId).map((r) => r.id);

      if (interviewIds.length) {
        const { error } = await ctx.supabase.from("interviews").delete().in("id", interviewIds);
        if (error) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
        }
      }
      if (orphanIds.length) {
        const { error } = await ctx.supabase.from("candidates").delete().in("id", orphanIds);
        if (error) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
        }
      }

      return { removed: removable.length, blocked: blocked.length };
    }),

  updateSchedule: protectedProcedure
    .input(
      z.object({
        candidateId: z.string(),
        scheduledAt: z.string().nullable().optional(),
        expiresAt: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data: c } = await ctx.supabase.from("candidates").select("batchId").eq("id", input.candidateId).single();
      if (!c?.batchId) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
      const { role, organizationId } = await verifyBatchAccess(ctx.supabase, c.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
      if (input.scheduledAt !== undefined) patch.scheduledAt = input.scheduledAt || null;
      if (input.expiresAt !== undefined) patch.expiresAt = input.expiresAt || null;
      const { error } = await ctx.supabase.from("candidates").update(patch).eq("id", input.candidateId);
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true };
    }),

  /**
   * Send the "you left your interview" WhatsApp follow-up to every left-early candidate in the
   * batch it has not reached (optionally limited to candidateIds). Sequential: each send is
   * deduped and reports its own reason when skipped or failed.
   */
  sendLeftFollowups: protectedProcedure
    .input(z.object({ batchId: z.string(), candidateIds: z.array(z.string()).max(500).optional() }))
    .mutation(async ({ ctx, input }) => {
      const { role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      let q = ctx.supabase
        .from("candidates")
        .select("id, sessionId, session:sessions!candidates_sessionId_fkey(status)")
        .eq("batchId", input.batchId);
      if (input.candidateIds?.length) q = q.in("id", input.candidateIds);
      const { data, error } = await q;
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });

      const { sendLeftInterviewFollowup } = await import("../left-interview-followup");
      const out = { sent: 0, failed: 0, skipped: 0, firstError: null as string | null };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of (data ?? []) as any[]) {
        const session = Array.isArray(row.session) ? row.session[0] : row.session;
        if (!row.sessionId || session?.status !== "ABANDONED") continue;
        const r = await sendLeftInterviewFollowup(String(row.sessionId), { manual: true });
        out[r.status]++;
        if (r.status !== "sent" && r.error && !out.firstError) out.firstError = r.error;
      }
      return out;
    }),

  /** Sends invite links. Omit candidateIds to send to the whole batch. */
  sendInvites: protectedProcedure
    .input(
      z.object({
        batchId: z.string(),
        candidateIds: z.array(z.string()).max(1000).optional(),
        channels: channelsSchema,
        emailProvider: z.enum(["resend", "brevo"]).optional(),
        whatsappProvider: z.enum(["resilio"]).optional(),
        onlyUnsent: z.boolean().default(false),
        defaultScheduledAt: z.string().nullable().optional(),
        defaultExpiresAt: z.string().nullable().optional(),
        candidateSchedules: z
          .array(
            z.object({
              candidateId: z.string(),
              scheduledAt: z.string().nullable().optional(),
              expiresAt: z.string().nullable().optional(),
            }),
          )
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { batch, role, organizationId } = await verifyBatchAccess(ctx.supabase, input.batchId, ctx.user.id, { write: true });
      await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.manage", role);
      if (!input.channels.email && !input.channels.whatsapp) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Choose at least one channel" });
      }

      const cfg = await loadDeliveryConfig(ctx.supabase, organizationId);
      const hasEmail = !!cfg.resend || !!cfg.brevo;
      if (input.channels.email && !hasEmail) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "No email provider (Resend or Brevo) is configured. Go to Settings → Integrations." });
      }
      if (input.channels.whatsapp && !cfg.resilio) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "WhatsApp (ResilioHub) is not configured. Go to Settings → Integrations." });
      }

      let query = ctx.supabase
        .from("candidates")
        .select(
          "id, name, email, phone, inviteToken, emailStatus, whatsappStatus, scheduledAt, expiresAt, inviteMessages, interview:interviews(title)",
        )
        .eq("batchId", batch.id);
      if (input.candidateIds?.length) query = query.in("id", input.candidateIds);
      const { data: candidates, error } = await query;
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });

      const settings = batch.settings as BatchSettings;
      const results: { candidateId: string; email?: string; whatsapp?: string; error?: string }[] = [];

      // Small concurrency keeps provider rate limits happy (Resend: 2 req/s default).
      const queue = [...(candidates ?? [])];
      const worker = async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          const override = input.candidateSchedules?.find((s) => s.candidateId === c.id);
          const scheduledAt = override?.scheduledAt !== undefined ? override.scheduledAt : input.defaultScheduledAt;
          const expiresAt = override?.expiresAt !== undefined ? override.expiresAt : input.defaultExpiresAt;

          const effectiveScheduledAt = scheduledAt !== undefined ? scheduledAt : (c.scheduledAt as string | null);
          const effectiveExpiresAt = expiresAt !== undefined ? expiresAt : (c.expiresAt as string | null);
          const scheduleNotice = formatScheduleNotice(effectiveScheduledAt, effectiveExpiresAt);

          const vars: TemplateVars = {
            name: c.name,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            interviewTitle: ((c.interview as any)?.title as string | undefined)?.split(" · ")[0] ?? batch.name,
            organization: cfg.organizationName,
            link: inviteLink(c.inviteToken),
            duration: `${settings.durationMinutes ?? 20} minutes`,
            batchName: batch.name,
            scheduledAt: effectiveScheduledAt ?? undefined,
            expiresAt: effectiveExpiresAt ?? undefined,
            scheduleNotice,
          };
          const update: Record<string, unknown> = {};
          if (scheduledAt !== undefined) update.scheduledAt = scheduledAt || null;
          if (expiresAt !== undefined) update.expiresAt = expiresAt || null;

          const errors: string[] = [];
          const row: (typeof results)[number] = { candidateId: c.id };

          const messagePatch: InviteMessages = {};
          if (input.channels.email && !(input.onlyUnsent && c.emailStatus === "sent")) {
            const r = await deliverEmail(cfg, c.email, vars, undefined, input.emailProvider);
            row.email = r.status;
            update.emailStatus = r.status;
            update.emailProvider = r.provider;
            if (r.status === "sent") {
              const sentAt = new Date().toISOString();
              update.emailSentAt = sentAt;
              messagePatch.email = {
                subject: r.subject,
                text: r.text,
                sentAt,
                provider: r.provider,
                to: String(c.email ?? ""),
              };
            }
            if (r.error) errors.push(`Email (${r.provider}): ${r.error}`);
          }
          if (input.channels.whatsapp && !(input.onlyUnsent && c.whatsappStatus === "sent")) {
            const phone = (c.phone as string | null)?.replace(/[\s()-]/g, "") || null;
            const r = await deliverWhatsapp(cfg, phone, vars);
            row.whatsapp = r.status;
            update.whatsappStatus = r.status;
            update.whatsappProvider = r.provider;
            if (r.status === "sent") {
              const sentAt = new Date().toISOString();
              update.whatsappSentAt = sentAt;
              messagePatch.whatsapp = {
                text: r.text,
                sentAt,
                provider: r.provider ?? "resilio",
                to: phone ?? "",
                templateName: r.templateName,
              };
            }
            if (r.error) errors.push(`WhatsApp: ${r.error}`);
          }
          if (Object.keys(messagePatch).length) {
            update.inviteMessages = mergeInviteMessages(c.inviteMessages, messagePatch);
          }
          if (Object.keys(update).length) {
            update.lastSendError = errors.length ? errors.join(" · ").slice(0, 500) : null;
            await ctx.supabase.from("candidates").update(update).eq("id", c.id);
          }
          if (errors.length) row.error = errors.join(" · ");
          results.push(row);

          // Dispatch outbound webhook if configured
          if (cfg.outboundWebhook && (update.emailStatus === "sent" || update.whatsappStatus === "sent")) {
            void dispatchOutboundWebhook({
              url: cfg.outboundWebhook.url,
              secret: cfg.outboundWebhook.secret,
              event: "candidate.invited",
              organizationId,
              subscribedEvents: cfg.outboundWebhook.events,
              data: {
                candidateId: c.id,
                name: c.name,
                email: c.email,
                phone: c.phone,
                batchId: batch.id,
                batchName: batch.name,
                interviewTitle: vars.interviewTitle,
                inviteLink: vars.link,
                scheduledAt: vars.scheduledAt,
                expiresAt: vars.expiresAt,
                emailStatus: update.emailStatus,
                emailProvider: update.emailProvider,
                whatsappStatus: update.whatsappStatus,
                whatsappProvider: update.whatsappProvider,
              },
            });
          }

          await new Promise((r) => setTimeout(r, 300));
        }
      };
      await Promise.all([worker(), worker()]);

      return {
        results,
        emailSent: results.filter((r) => r.email === "sent").length,
        whatsappSent: results.filter((r) => r.whatsapp === "sent").length,
        failed: results.filter((r) => r.error).length,
      };
    }),

  delete: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const { role, organizationId } = await verifyBatchAccess(ctx.supabase, input.id, ctx.user.id, { write: true });
    await assertCan(ctx.supabase, organizationId, ctx.user.id, "batches.delete", role);
    // Interviews cascade to their candidates, questions and sessions.
    await ctx.supabase.from("interviews").delete().eq("batchId", input.id);
    const { error } = await ctx.supabase.from("interview_batches").delete().eq("id", input.id);
    if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
    return { ok: true };
  }),
});
