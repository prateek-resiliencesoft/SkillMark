import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { nanoid } from "@/lib/id";
import { RECOMMENDATIONS, normalizePlan, type Recommendation, type Round1Context } from "@/lib/round-two/types";
import { composeAiObjective, planToQuestionRows } from "@/lib/rounds/ai-objective";
import { canAddNextRound, combinedScore, decisionLockReason, roundsSignature } from "@/lib/rounds/model";
import { summarizePipeline } from "@/lib/rounds/pipeline";
import { priorRoundsPrompt, type PriorRoundContext } from "@/lib/rounds/prior-context";
import { inviteLink } from "../batch-access";
import type { Context } from "../context";
import { sendCandidateInvite } from "../invite-delivery";
import { callJson, clip } from "../round-two/ai";
import { buildRound1Context } from "../round-two/context";
import { isProjectManager, requireProjectManager } from "../round-two/access";
import { generateQuestionPlan } from "../round-two/plan";
import { planChatErrorToTrpc } from "../round-two/plan-chat-errors";
import { getSessionOverallScore, type SessionScoreInsights } from "@/lib/session-score";
import { loadLatestRounds, loadPriorRounds, loadProjectRounds, loadRoundsByCandidate, loadTimeline, type TimelineRound } from "../rounds/timeline";
import { sendDeclineRejection, sendFinalApprovalWhatsapp } from "../decline-rejection";
import { finalApprovalBlockMessage, finalApprovalEligibility } from "@/lib/rounds/final-approval";
import { hasProjectAccess, protectedProcedure, router } from "../trpc";
import { planItemSchema } from "./roundTwo";

const log = createLogger("router/rounds");
type Db = Context["supabase"];

interface Chain {
  candidate: { id: string; name: string; email: string | null; phone: string | null; sessionId: string | null };
  interview: { id: string; title: string; objective: string | null; projectId: string };
  organizationId: string;
  projectId: string;
}

/** The round 1 candidate (chain owner) with its interview and org. */
async function loadChain(db: Db, candidateId: string): Promise<Chain> {
  const { data: c } = await db
    .from("candidates")
    .select('id, name, email, phone, "sessionId", interview:interviews!inner(id, title, objective, projectId, project:projects!inner(organizationId))')
    .eq("id", candidateId)
    .maybeSingle();
  if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
  const iv = c.interview as unknown as { id: string; title: string; objective: string | null; projectId: string; project: { organizationId: string } };
  return {
    candidate: {
      id: c.id as string,
      name: c.name as string,
      email: (c.email as string | null) ?? null,
      phone: (c.phone as string | null) ?? null,
      sessionId: (c.sessionId as string | null) ?? null,
    },
    interview: { id: iv.id, title: iv.title, objective: iv.objective, projectId: iv.projectId },
    organizationId: iv.project.organizationId,
    projectId: iv.projectId,
  };
}

interface RoundRowDb {
  id: string;
  organizationId: string;
  projectId: string;
  candidateId: string;
  roundNumber: number;
  kind: "ai" | "manual";
  aiMode: "fixed" | "dynamic" | null;
  objective: string | null;
  questionPlan: unknown;
  aiInterviewId: string | null;
  aiCandidateId: string | null;
  expiresAt: string | null;
  cancelledAt: string | null;
  aiSummary: { text: string; recommendation: Recommendation | null; strengths: string[]; concerns: string[]; signature: string; generatedAt: string } | null;
}

async function loadRound(db: Db, roundId: string): Promise<RoundRowDb> {
  const { data } = await db.from("candidate_rounds").select("*").eq("id", roundId).maybeSingle();
  if (!data) throw new TRPCError({ code: "NOT_FOUND", message: "Round not found" });
  return data as RoundRowDb;
}

function requireAiRound(r: RoundRowDb): asserts r is RoundRowDb & { kind: "ai"; aiInterviewId: string } {
  if (r.kind !== "ai" || !r.aiInterviewId) throw new TRPCError({ code: "BAD_REQUEST", message: "This is not an AI round" });
}

function asPrior(r: TimelineRound): PriorRoundContext {
  return { roundNumber: r.roundNumber, kind: r.kind, score: r.score, summary: r.summary.slice(0, 1500), strengths: r.strengths, concerns: r.concerns };
}

/** Everything the AI interviewer should know from earlier, finished rounds (round 1 included). */
async function earlierRoundsText(db: Db, candidateId: string, beforeRound: number): Promise<string> {
  const timeline = await loadTimeline(db, candidateId);
  return priorRoundsPrompt(
    timeline
      .filter((r) => r.roundNumber < beforeRound && (r.status === "completed" || r.status === "ended"))
      .map(asPrior),
  );
}

type Actor = { supabase: Db; user: { id: string } };

async function createAiRound(
  ctx: Actor,
  input: { candidateId: string; aiMode: "fixed" | "dynamic"; objective: string; expiresInDays: number },
) {
    const chain = await loadChain(ctx.supabase, input.candidateId);
    await requireProjectManager(ctx.supabase, chain.organizationId, chain.projectId, ctx.user.id);
    const timeline = await loadTimeline(ctx.supabase, input.candidateId);
    const gate = canAddNextRound(timeline);
    if (!gate.ok) throw new TRPCError({ code: "CONFLICT", message: gate.reason });

    const { data: source } = await ctx.supabase.from("interviews").select("*").eq("id", chain.interview.id).single();
    if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Round 1 interview not found" });
    // Copy Round 1's interview settings; never its identity, share slug or batch.
    const { id: _id, createdAt: _c, updatedAt: _u, publicSlug: _s, batchId: _b, ...rest } = source as Record<string, unknown>;
    void _id; void _c; void _u; void _s; void _b;
    const earlier = await earlierRoundsText(ctx.supabase, input.candidateId, gate.roundNumber);
    const { data: hidden, error: ivErr } = await ctx.supabase
      .from("interviews")
      .insert({
        ...rest,
        title: `Round ${gate.roundNumber} · ${chain.interview.title}`,
        objective: composeAiObjective({ baseObjective: chain.interview.objective, roundObjective: input.objective, aiMode: input.aiMode, earlierRounds: earlier }),
        userId: ctx.user.id,
        isActive: true,
        requireInvite: true,
        invitedEmails: [],
        publicSlug: null,
        batchId: null,
        roundOwnerCandidateId: input.candidateId,
      })
      .select("id")
      .single();
    if (ivErr || !hidden) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: ivErr?.message ?? "Could not create the round" });

    const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString();
    const fields = {
      kind: "ai" as const,
      aiMode: input.aiMode,
      objective: input.objective || null,
      aiInterviewId: hidden.id,
      aiCandidateId: null,
      roundTwoId: null,
      expiresAt,
      cancelledAt: null,
      decision: null,
      decidedAt: null,
      decidedBy: null,
      decisionReason: null,
      decisionNotifiedAt: null,
      questionPlan: [],
    };
    // A cancelled / no-show manual round is replaced in place (its interview row stays as history).
    const replaceId = gate.replaces ? timeline.find((r) => r.roundNumber === gate.roundNumber)?.id ?? null : null;
    const { data: round, error } = replaceId
      ? await ctx.supabase
          .from("candidate_rounds")
          .update({ ...fields, createdBy: ctx.user.id, updatedAt: new Date().toISOString() })
          .eq("id", replaceId)
          .select("id")
          .single()
      : await ctx.supabase
          .from("candidate_rounds")
          .insert({
            organizationId: chain.organizationId,
            projectId: chain.projectId,
            candidateId: input.candidateId,
            roundNumber: gate.roundNumber,
            ...fields,
            createdBy: ctx.user.id,
          })
          .select("id")
          .single();
    if (error || !round) {
      await ctx.supabase.from("interviews").delete().eq("id", hidden.id as string);
      throw new TRPCError({ code: error?.code === "23505" ? "CONFLICT" : "INTERNAL_SERVER_ERROR", message: error?.code === "23505" ? "A round was just added for this candidate. Refresh." : error?.message ?? "Could not create the round" });
    }
    return { id: round.id as string, roundNumber: gate.roundNumber };
}

async function saveAiRoundPlan(
  ctx: Actor,
  input: { roundId: string; questionPlan: z.infer<typeof planItemSchema>[]; aiMode: "fixed" | "dynamic"; objective: string; expiresInDays?: number },
) {
    const round = await loadRound(ctx.supabase, input.roundId);
    await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
    requireAiRound(round);
    if (round.aiCandidateId) throw new TRPCError({ code: "BAD_REQUEST", message: "The invite was already sent. The questions can no longer change." });
    if (input.aiMode === "fixed" && input.questionPlan.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Add at least one question." });

    const chain = await loadChain(ctx.supabase, round.candidateId);
    const earlier = await earlierRoundsText(ctx.supabase, round.candidateId, round.roundNumber);
    const rows = planToQuestionRows(input.aiMode, input.questionPlan);

    await ctx.supabase.from("questions").delete().eq("interviewId", round.aiInterviewId);
    const { error: qErr } = await ctx.supabase.from("questions").insert(rows.map((q) => ({ ...q, interviewId: round.aiInterviewId })));
    if (qErr) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: qErr.message });
    await ctx.supabase
      .from("interviews")
      .update({
        objective: composeAiObjective({ baseObjective: chain.interview.objective, roundObjective: input.objective, aiMode: input.aiMode, earlierRounds: earlier }),
        updatedAt: new Date().toISOString(),
      })
      .eq("id", round.aiInterviewId);
    await ctx.supabase
      .from("candidate_rounds")
      .update({
        questionPlan: input.questionPlan,
        aiMode: input.aiMode,
        objective: input.objective || null,
        ...(input.expiresInDays ? { expiresAt: new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString() } : {}),
        updatedAt: new Date().toISOString(),
      })
      .eq("id", round.id);
    return { ok: true };
}

async function sendAiRoundInvite(ctx: Actor, input: { roundId: string; sendEmail: boolean }) {
    const round = await loadRound(ctx.supabase, input.roundId);
    await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
    requireAiRound(round);
    if (round.cancelledAt) throw new TRPCError({ code: "BAD_REQUEST", message: "This round was cancelled." });
    if (round.aiCandidateId) throw new TRPCError({ code: "BAD_REQUEST", message: "The invite was already sent." });
    const { count } = await ctx.supabase.from("questions").select("id", { count: "exact", head: true }).eq("interviewId", round.aiInterviewId);
    if (!count) throw new TRPCError({ code: "BAD_REQUEST", message: "Save the question plan before sending the invite." });

    const chain = await loadChain(ctx.supabase, round.candidateId);
    if (input.sendEmail && !chain.candidate.email) throw new TRPCError({ code: "BAD_REQUEST", message: "This candidate has no email address." });
    const expiresAt = round.expiresAt && Date.parse(round.expiresAt) > Date.now() ? round.expiresAt : new Date(Date.now() + 7 * 86_400_000).toISOString();

    const { data: cand, error } = await ctx.supabase
      .from("candidates")
      .insert({
        interviewId: round.aiInterviewId,
        name: chain.candidate.name,
        email: chain.candidate.email,
        phone: chain.candidate.phone,
        inviteToken: nanoid(12),
        expiresAt,
      })
      .select("id, inviteToken")
      .single();
    if (error || !cand) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error?.message ?? "Could not create the invite" });
    await ctx.supabase.from("candidate_rounds").update({ aiCandidateId: cand.id, expiresAt, updatedAt: new Date().toISOString() }).eq("id", round.id);

    const delivery = input.sendEmail ? await sendCandidateInvite(ctx.supabase, round.organizationId, cand.id as string, { email: true, whatsapp: false }) : {};
    return { inviteUrl: inviteLink(cand.inviteToken as string), expiresAt, delivery };
}

async function decideRound(ctx: Actor, input: { roundId: string; decision: "approved" | "rejected" | "hold" | "none"; reason?: string }) {
  const round = await loadRound(ctx.supabase, input.roundId);
  await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
  const timeline = await loadTimeline(ctx.supabase, round.candidateId);
  const me = timeline.find((r) => r.id === round.id);
  if (!me) throw new TRPCError({ code: "NOT_FOUND", message: "Round not found" });
  // A later round builds on this decision: approve / reject / hold / reopen are all locked.
  const locked = decisionLockReason(timeline, me.roundNumber);
  if (locked) throw new TRPCError({ code: "CONFLICT", message: locked });
  if (input.decision !== "none" && me.status !== "completed" && me.status !== "ended") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Finish the round before deciding." });
  }
  const now = new Date().toISOString();
  const clearing = input.decision === "none";
  await ctx.supabase
    .from("candidate_rounds")
    .update({
      decision: clearing ? null : input.decision,
      decidedBy: clearing ? null : ctx.user.id,
      decidedAt: clearing ? null : now,
      decisionReason: input.decision === "rejected" ? input.reason?.trim() || null : null,
      decisionNotifiedAt: null,
      updatedAt: now,
    })
    .eq("id", round.id);
  return { ok: true };
}

export const roundsRouter = router({
  /** Round 1 + every next round, combined score, whether another round may be added, cached cross-round summary. */
  timeline: protectedProcedure.input(z.object({ candidateId: z.string() })).query(async ({ ctx, input }) => {
    const chain = await loadChain(ctx.supabase, input.candidateId);
    if (!(await hasProjectAccess(ctx.supabase, chain.projectId, ctx.user.id))) throw new TRPCError({ code: "FORBIDDEN" });
    const canManage = await isProjectManager(ctx.supabase, chain.organizationId, chain.projectId, ctx.user.id);
    const rounds = await loadTimeline(ctx.supabase, input.candidateId);

    const inviteUrls: Record<string, string> = {};
    const aiCandidateIds = rounds.map((r) => r.aiCandidateId).filter((x): x is string => !!x);
    if (canManage && aiCandidateIds.length) {
      const { data } = await ctx.supabase.from("candidates").select("id, inviteToken").in("id", aiCandidateIds);
      for (const c of data ?? []) if (c.inviteToken) inviteUrls[c.id as string] = inviteLink(c.inviteToken as string);
    }

    const latestNext = [...rounds].reverse().find((r) => r.id);
    const cached = latestNext?.id
      ? (((await ctx.supabase.from("candidate_rounds").select('"aiSummary"').eq("id", latestNext.id).maybeSingle()).data?.aiSummary ?? null) as RoundRowDb["aiSummary"])
      : null;
    const signature = roundsSignature(rounds);

    return {
      interviewId: chain.interview.id,
      rounds: rounds.map((r) => ({ ...r, inviteUrl: r.aiCandidateId ? inviteUrls[r.aiCandidateId] ?? null : null })),
      combinedScore: combinedScore(rounds),
      canManage,
      canAdd: canAddNextRound(rounds),
      summary: cached ? { ...cached, stale: cached.signature !== signature } : null,
    };
  }),

  /** Start an AI next round: a draft with its own hidden interview. */
  createAi: protectedProcedure
    .input(
      z.object({
        candidateId: z.string(),
        aiMode: z.enum(["fixed", "dynamic"]).default("fixed"),
        objective: z.string().trim().max(2000).default(""),
        expiresInDays: z.number().int().min(1).max(60).default(7),
      }),
    )
    .mutation(({ ctx, input }) => createAiRound(ctx, input)),

  /** Save the AI round's plan (draft only): rewrites the hidden interview's questions and objective. */
  saveAiPlan: protectedProcedure
    .input(
      z.object({
        roundId: z.string(),
        questionPlan: z.array(planItemSchema).max(40),
        aiMode: z.enum(["fixed", "dynamic"]),
        objective: z.string().trim().max(2000).default(""),
        expiresInDays: z.number().int().min(1).max(60).optional(),
      }),
    )
    .mutation(({ ctx, input }) => saveAiRoundPlan(ctx, input)),

  /** AI drafts a question plan from all earlier rounds. Does not save; the client edits then calls saveAiPlan. */
  draftAiPlan: protectedProcedure
    .input(
      z.object({
        roundId: z.string(),
        instruction: z.string().trim().max(4000).default(""),
        history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) })).max(40).default([]),
        durationMin: z.number().int().min(10).max(240).default(30),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const round = await loadRound(ctx.supabase, input.roundId);
      await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
      requireAiRound(round);
      const chain = await loadChain(ctx.supabase, round.candidateId);
      try {
        const context: Round1Context = await buildRound1Context(ctx.supabase, round.organizationId, round.candidateId, chain.candidate.sessionId);
        const priorRounds = await loadPriorRounds(ctx.supabase, round.candidateId, round.roundNumber);
        if (priorRounds.length) context.priorRounds = priorRounds;
        if (round.objective) context.objective = round.objective;
        const out = await generateQuestionPlan({
          roundTwoId: round.id,
          organizationId: round.organizationId,
          userId: ctx.user.id,
          context,
          durationMin: input.durationMin,
          currentPlan: normalizePlan(round.questionPlan),
          history: input.history,
          instruction: input.instruction || `Draft the round ${round.roundNumber} question plan from the earlier rounds.`,
        });
        return { reply: out.reply, plan: out.plan, gaps: out.gaps };
      } catch (err) {
        const mapped = planChatErrorToTrpc(err);
        log.warn("draftAiPlan failed", round.id, `code=${mapped.code}`, (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300));
        throw mapped;
      }
    }),

  /** Create the candidate's invite for an AI round. Returns the link; optionally emails it. */
  sendAiInvite: protectedProcedure
    .input(z.object({ roundId: z.string(), sendEmail: z.boolean().default(true) }))
    .mutation(({ ctx, input }) => sendAiRoundInvite(ctx, input)),

  /** Remove an AI round that has not started (frees its number, kills the invite link). */
  cancelAi: protectedProcedure.input(z.object({ roundId: z.string() })).mutation(async ({ ctx, input }) => {
    const round = await loadRound(ctx.supabase, input.roundId);
    await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
    requireAiRound(round);
    const timeline = await loadTimeline(ctx.supabase, round.candidateId);
    const me = timeline.find((r) => r.id === round.id);
    if (!me || (me.status !== "draft" && me.status !== "invited" && me.status !== "expired" && me.status !== "cancelled")) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Only a round that has not started can be removed." });
    }
    await ctx.supabase.from("candidate_rounds").delete().eq("id", round.id);
    if (round.aiCandidateId) await ctx.supabase.from("candidates").delete().eq("id", round.aiCandidateId);
    await ctx.supabase.from("interviews").delete().eq("id", round.aiInterviewId);
    return { ok: true };
  }),

  /**
   * Remove a manual round that was never scheduled (a draft). Cancel semantics, no delete: the
   * interview row becomes `cancelled` and the chain row gets `cancelledAt`, so the same round
   * number is reused in place by the next Add.
   */
  removeManualDraft: protectedProcedure.input(z.object({ roundId: z.string() })).mutation(async ({ ctx, input }) => {
    const round = await loadRound(ctx.supabase, input.roundId);
    await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
    if (round.kind !== "manual") throw new TRPCError({ code: "BAD_REQUEST", message: "This is not a manual round" });
    const timeline = await loadTimeline(ctx.supabase, round.candidateId);
    const me = timeline.find((r) => r.id === round.id);
    if (!me || me.status !== "draft") throw new TRPCError({ code: "BAD_REQUEST", message: "Only a draft that was never scheduled can be removed." });
    if (timeline.some((r) => r.roundNumber > me.roundNumber)) {
      throw new TRPCError({ code: "CONFLICT", message: `Round ${me.roundNumber + 1} exists. Remove it first.` });
    }
    const now = new Date().toISOString();
    if (me.roundTwoId) {
      await ctx.supabase.from("round_two_interviews").update({ status: "cancelled", updatedAt: now }).eq("id", me.roundTwoId).eq("status", "draft");
    }
    await ctx.supabase.from("candidate_rounds").update({ cancelledAt: now, updatedAt: now }).eq("id", round.id);
    return { ok: true };
  }),

  /** Give an invited / expired AI round's link more days. */
  extendAiInvite: protectedProcedure
    .input(z.object({ roundId: z.string(), days: z.number().int().min(1).max(60).default(7) }))
    .mutation(async ({ ctx, input }) => {
      const round = await loadRound(ctx.supabase, input.roundId);
      await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
      requireAiRound(round);
      if (!round.aiCandidateId) throw new TRPCError({ code: "BAD_REQUEST", message: "No invite has been sent yet." });
      const timeline = await loadTimeline(ctx.supabase, round.candidateId);
      const me = timeline.find((r) => r.id === round.id);
      if (!me || (me.status !== "invited" && me.status !== "expired")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only an unused invite can be extended." });
      }
      const expiresAt = new Date(Date.now() + input.days * 86_400_000).toISOString();
      await ctx.supabase.from("candidate_rounds").update({ expiresAt, updatedAt: new Date().toISOString() }).eq("id", round.id);
      await ctx.supabase.from("candidates").update({ expiresAt }).eq("id", round.aiCandidateId);
      return { expiresAt };
    }),

  /** Approved candidates in a project with their newest next round, and whether they await another round. */
  queue: protectedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) => {
    if (!(await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id))) throw new TRPCError({ code: "FORBIDDEN" });
    const { data: interviews } = await ctx.supabase
      .from("interviews")
      .select("id, title")
      .eq("projectId", input.projectId)
      .is("roundOwnerCandidateId", null);
    const ids = (interviews ?? []).map((i) => i.id as string);
    if (ids.length === 0) return { candidates: [] };
    const titles = new Map((interviews ?? []).map((i) => [i.id as string, i.title as string]));

    const { data: rows } = await ctx.supabase
      .from("candidates")
      .select(
        'id, name, email, "interviewId", "sessionId", "watchlistedAt", "updatedAt", session:sessions!candidates_sessionId_fkey(id, insights)',
      )
      .in("interviewId", ids)
      .eq("decisionStatus", "approved")
      .is("watchlistDismissedAt", null)
      .order("updatedAt", { ascending: false })
      .limit(300);

    const latest = await loadLatestRounds(ctx.supabase, (rows ?? []).map((r) => r.id as string));
    return {
      candidates: (rows ?? []).map((r) => {
        const session = r.session as unknown as { id: string; insights: unknown } | null;
        const l = latest.get(r.id as string) ?? null;
        const replaceable = !!l && l.kind === "manual" && (l.status === "cancelled" || l.status === "no_show");
        const isDraft = !!l && l.status === "draft";
        return {
          id: r.id as string,
          name: r.name as string,
          interviewId: r.interviewId as string,
          interviewTitle: titles.get(r.interviewId as string) ?? "",
          sessionId: session?.id ?? (r.sessionId as string | null) ?? null,
          round1Score: getSessionOverallScore(session?.insights as SessionScoreInsights),
          approvedAt: (r.watchlistedAt as string | null) ?? (r.updatedAt as string),
          latest: l ? { roundNumber: l.roundNumber, kind: l.kind, status: l.status, decision: l.decision, id: l.id } : null,
          awaiting: !l || l.decision === "approved" || replaceable || isDraft,
          nextRoundNumber: replaceable || isDraft ? l!.roundNumber : (l?.roundNumber ?? 1) + 1,
        };
      }),
    };
  }),

  /** Reuse an existing interview's questions as a plan for an AI round. */
  templateQuestions: protectedProcedure.input(z.object({ interviewId: z.string() })).query(async ({ ctx, input }) => {
    const { data: iv } = await ctx.supabase.from("interviews").select("projectId").eq("id", input.interviewId).maybeSingle();
    if (!iv?.projectId || !(await hasProjectAccess(ctx.supabase, iv.projectId as string, ctx.user.id))) throw new TRPCError({ code: "FORBIDDEN" });
    const { data } = await ctx.supabase
      .from("questions")
      .select("text, followUpPrompts")
      .eq("interviewId", input.interviewId)
      .order("order", { ascending: true })
      .limit(40);
    return (data ?? [])
      .map((q, i) => {
        const followUps = Array.isArray(q.followUpPrompts)
          ? (q.followUpPrompts as unknown[]).filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 5).map((s) => s.slice(0, 500))
          : [];
        return {
          id: `t${i + 1}`,
          text: String(q.text ?? "").trim().slice(0, 1000),
          category: "other" as const,
          ...(followUps.length ? { followUps } : {}),
        };
      })
      .filter((q) => q.text.length > 0);
  }),

  /** Every next round in a project (newest first). */
  list: protectedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) => {
    if (!(await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id))) throw new TRPCError({ code: "FORBIDDEN" });
    const rounds = await loadProjectRounds(ctx.supabase, input.projectId);
    const candidateIds = [...new Set(rounds.map((r) => r.candidateId))];
    const { data: cands } = candidateIds.length
      ? await ctx.supabase.from("candidates").select("id, name").in("id", candidateIds)
      : { data: [] as { id: string; name: string }[] };
    const names = new Map((cands ?? []).map((c) => [c.id as string, c.name as string]));
    return rounds
      .filter((r) => r.status !== "draft" || r.kind === "ai")
      .map((r) => ({
        id: r.id as string,
        candidateId: r.candidateId,
        candidateName: names.get(r.candidateId) ?? "",
        roundNumber: r.roundNumber,
        kind: r.kind,
        status: r.status,
        decision: r.decision,
        score: r.score,
        title: r.title,
        roundTwoId: r.roundTwoId,
        aiInterviewId: r.aiInterviewId,
        sessionId: r.sessionId,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
      }));
  }),

  /**
   * Approve, reject or hold a finished next round (round 1 keeps using the candidate decision).
   * `none` clears the decision (resume a hold, undo, reopen a rejection); it is refused once a later round exists.
   */
  decide: protectedProcedure
    .input(
      z.object({
        roundId: z.string(),
        decision: z.enum(["approved", "rejected", "hold", "none"]),
        reason: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(({ ctx, input }) => decideRound(ctx, input)),

  /** Decide several rounds at once. Each result says whether that round was updated. */
  bulkDecide: protectedProcedure
    .input(
      z.object({
        roundIds: z.array(z.string()).min(1).max(50),
        decision: z.enum(["approved", "rejected", "hold", "none"]),
        reason: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const results: { roundId: string; ok: boolean; error?: string }[] = [];
      for (const roundId of input.roundIds) {
        try {
          await decideRound(ctx, { roundId, decision: input.decision, reason: input.reason });
          results.push({ roundId, ok: true });
        } catch (err) {
          results.push({ roundId, ok: false, error: err instanceof Error ? err.message : "Failed" });
        }
      }
      return { results };
    }),

  /** Tell the candidate (email + WhatsApp, org templates) that they were not moving forward. Records when. */
  notifyRejected: protectedProcedure.input(z.object({ roundId: z.string() })).mutation(async ({ ctx, input }) => {
    const round = await loadRound(ctx.supabase, input.roundId);
    await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
    const { data: row } = await ctx.supabase.from("candidate_rounds").select('decision, "decisionReason", "decisionNotifiedAt"').eq("id", round.id).maybeSingle();
    if (row?.decision !== "rejected") throw new TRPCError({ code: "BAD_REQUEST", message: "This round is not rejected." });
    if (row.decisionNotifiedAt) return { skipped: "already_sent" as const };
    const chain = await loadChain(ctx.supabase, round.candidateId);
    if (!chain.candidate.sessionId) return { skipped: "no_session" as const };
    const delivery = await sendDeclineRejection(ctx.supabase, chain.candidate.sessionId, round.organizationId, { reason: (row.decisionReason as string | null) ?? undefined, roundNumber: round.roundNumber });
    const sent = delivery.email?.status === "sent" || delivery.whatsapp?.status === "sent";
    if (sent) await ctx.supabase.from("candidate_rounds").update({ decisionNotifiedAt: new Date().toISOString() }).eq("id", round.id);
    return { delivery };
  }),

  /**
   * "Send final approval": WhatsApp (next_round_update_utility) that the candidate cleared all rounds.
   * Only from the final round, once it is approved; approving never sends it. Sent once:
   * `decisionNotifiedAt` records it (and is cleared if the decision changes).
   */
  sendFinalApproval: protectedProcedure.input(z.object({ roundId: z.string() })).mutation(async ({ ctx, input }) => {
    const round = await loadRound(ctx.supabase, input.roundId);
    await requireProjectManager(ctx.supabase, round.organizationId, round.projectId, ctx.user.id);
    const { data: row } = await ctx.supabase.from("candidate_rounds").select('"decisionNotifiedAt"').eq("id", round.id).maybeSingle();
    const timeline = await loadTimeline(ctx.supabase, round.candidateId);
    const me = timeline.find((r) => r.id === round.id);
    if (!me) throw new TRPCError({ code: "NOT_FOUND", message: "Round not found" });
    const gate = finalApprovalEligibility(timeline, me.roundNumber, (row?.decisionNotifiedAt as string | null) ?? null);
    if (!gate.ok) {
      if (gate.reason === "already_sent") return { skipped: "already_sent" as const };
      throw new TRPCError({ code: "BAD_REQUEST", message: finalApprovalBlockMessage(gate.reason) });
    }
    const chain = await loadChain(ctx.supabase, round.candidateId);
    const whatsapp = await sendFinalApprovalWhatsapp(ctx.supabase, round.organizationId, {
      name: chain.candidate.name,
      phone: chain.candidate.phone,
    });
    if (whatsapp.status === "sent") {
      await ctx.supabase.from("candidate_rounds").update({ decisionNotifiedAt: new Date().toISOString() }).eq("id", round.id);
    }
    return { whatsapp };
  }),

  /** Add the same AI round to several candidates (create, save the plan, send the invite). Failures leave a draft. */
  bulkAddAi: protectedProcedure
    .input(
      z.object({
        candidateIds: z.array(z.string()).min(1).max(50),
        aiMode: z.enum(["fixed", "dynamic"]).default("fixed"),
        objective: z.string().trim().max(2000).default(""),
        questionPlan: z.array(planItemSchema).max(40).default([]),
        expiresInDays: z.number().int().min(1).max(60).default(7),
        sendEmail: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.aiMode === "fixed" && input.questionPlan.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Add at least one question." });
      const results: { candidateId: string; ok: boolean; roundNumber?: number; error?: string }[] = [];
      for (const candidateId of input.candidateIds) {
        let roundId: string | null = null;
        try {
          const created = await createAiRound(ctx, { candidateId, aiMode: input.aiMode, objective: input.objective, expiresInDays: input.expiresInDays });
          roundId = created.id;
          await saveAiRoundPlan(ctx, { roundId, questionPlan: input.questionPlan, aiMode: input.aiMode, objective: input.objective, expiresInDays: input.expiresInDays });
          await sendAiRoundInvite(ctx, { roundId, sendEmail: input.sendEmail });
          results.push({ candidateId, ok: true, roundNumber: created.roundNumber });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Failed";
          results.push({ candidateId, ok: false, error: roundId ? `${msg} (saved as a draft)` : msg });
        }
      }
      return { results };
    }),

  /**
   * One row per approved candidate for the Next Rounds page: where they stand (needs action, in progress,
   * on hold, finished), their rounds so far and the combined score.
   */
  pipeline: protectedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) => {
    if (!(await hasProjectAccess(ctx.supabase, input.projectId, ctx.user.id))) throw new TRPCError({ code: "FORBIDDEN" });
    const { data: project } = await ctx.supabase.from("projects").select('"organizationId"').eq("id", input.projectId).maybeSingle();
    const canManage = project ? await isProjectManager(ctx.supabase, project.organizationId as string, input.projectId, ctx.user.id) : false;
    const { data: interviews } = await ctx.supabase.from("interviews").select("id, title").eq("projectId", input.projectId).is("roundOwnerCandidateId", null);
    const ids = (interviews ?? []).map((i) => i.id as string);
    if (ids.length === 0) return { canManage, interviews: [] as { id: string; title: string }[], candidates: [] };
    const titles = new Map((interviews ?? []).map((i) => [i.id as string, i.title as string]));

    const { data: rows } = await ctx.supabase
      .from("candidates")
      .select('id, name, "interviewId", "sessionId", "watchlistedAt", "watchlistDismissedAt", "updatedAt", session:sessions!candidates_sessionId_fkey(id, insights)')
      .in("interviewId", ids)
      .eq("decisionStatus", "approved")
      .order("updatedAt", { ascending: false })
      .limit(500);

    const byCandidate = await loadRoundsByCandidate(ctx.supabase, (rows ?? []).map((r) => r.id as string));
    const candidates = (rows ?? [])
      .filter((r) => !r.watchlistDismissedAt || byCandidate.has(r.id as string))
      .map((r) => {
        const session = r.session as unknown as { id: string; insights: unknown } | null;
        const round1Score = getSessionOverallScore(session?.insights as SessionScoreInsights);
        const next = byCandidate.get(r.id as string) ?? [];
        const round1 = { roundNumber: 1, kind: "ai" as const, status: "completed" as const, decision: "approved" as const, score: round1Score };
        const all = [round1, ...next];
        const summary = summarizePipeline(all);
        const latest = next[next.length - 1] ?? null;
        const approvedAt = (r.watchlistedAt as string | null) ?? (r.updatedAt as string);
        return {
          id: r.id as string,
          name: r.name as string,
          interviewId: r.interviewId as string,
          interviewTitle: titles.get(r.interviewId as string) ?? "",
          sessionId: session?.id ?? (r.sessionId as string | null) ?? null,
          round1Score,
          approvedAt,
          combinedScore: combinedScore(all),
          state: summary.state,
          group: summary.group,
          label: summary.label,
          currentRound: summary.currentRound,
          nextRoundNumber: summary.nextRoundNumber,
          since: latest?.decidedAt ?? latest?.createdAt ?? approvedAt,
          latest: latest ? { id: latest.id, kind: latest.kind, status: latest.status, decision: latest.decision, score: latest.score } : null,
          canAdd: canAddNextRound(all).ok,
          rounds: all.map((x) => ({ roundNumber: x.roundNumber, kind: x.kind, status: x.status, decision: x.decision, score: x.score })),
        };
      });
    return { canManage, interviews: (interviews ?? []).map((i) => ({ id: i.id as string, title: i.title as string })), candidates };
  }),

  /** AI summary across all finished rounds, cached on the latest next round until a round changes. */
  generateSummary: protectedProcedure.input(z.object({ candidateId: z.string() })).mutation(async ({ ctx, input }) => {
    const chain = await loadChain(ctx.supabase, input.candidateId);
    await requireProjectManager(ctx.supabase, chain.organizationId, chain.projectId, ctx.user.id);
    const timeline = await loadTimeline(ctx.supabase, input.candidateId);
    const finished = timeline.filter((r) => r.status === "completed" || r.status === "ended");
    const latestNext = [...timeline].reverse().find((r) => r.id);
    if (!latestNext?.id || finished.length < 2) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Finish at least one next round to get a cross-round summary." });
    }
    const body = [
      `Candidate: ${chain.candidate.name}`,
      ...timeline.map((r) => `Round ${r.roundNumber} decision: ${r.decision}`),
      "",
      priorRoundsPrompt(finished.map(asPrior)),
    ].join("\n");
    try {
      const { data } = await callJson<{ summary?: unknown; recommendation?: unknown; strengths?: unknown; concerns?: unknown }>({
        organizationId: chain.organizationId,
        task: "report",
        maxTokens: 900,
        temperature: 0.2,
        system:
          "You summarise one candidate's multi-round hiring process for the hiring manager. Return JSON: " +
          '{"summary": string (max 120 words, how the rounds fit together, consistency and trend), ' +
          `"recommendation": one of ${RECOMMENDATIONS.map((r) => `"${r}"`).join(", ")}, ` +
          '"strengths": string[] (max 4), "concerns": string[] (max 4)}. Only use the data given.',
        messages: [{ role: "user", content: clip(body, 20_000) }],
      });
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 4) : []);
      const rec = RECOMMENDATIONS.find((r) => r === data.recommendation) ?? null;
      const stored = {
        text: typeof data.summary === "string" ? data.summary.trim() : "",
        recommendation: rec,
        strengths: list(data.strengths),
        concerns: list(data.concerns),
        signature: roundsSignature(timeline),
        generatedAt: new Date().toISOString(),
      };
      if (!stored.text) throw new Error("empty summary");
      await ctx.supabase.from("candidate_rounds").update({ aiSummary: stored, updatedAt: new Date().toISOString() }).eq("id", latestNext.id);
      return { ...stored, stale: false };
    } catch (err) {
      log.warn("generateSummary failed", input.candidateId, (err instanceof Error ? err.message : String(err)).slice(0, 300));
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not generate the summary. Try again." });
    }
  }),
});
