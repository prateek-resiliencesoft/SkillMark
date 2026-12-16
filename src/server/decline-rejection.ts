import "server-only";
import { createLogger } from "@/lib/logger";
import { sendBrevoEmail, sendResendEmail, sendResilioTemplate } from "@/lib/messaging/providers";
import {
  APPROVAL_EMAIL_SUBJECT,
  APPROVAL_NEXT_ROUND_PENDING,
  DECLINE_EMAIL_SUBJECT,
  DECLINE_WITH_REASON_EMAIL_SUBJECT,
  approvalEmailHtml,
  declineEmailHtml,
  declineWithReasonEmailHtml,
  hasDeclineReason,
  normalizeWhatsappPhone,
  renderApprovalEmailText,
  renderDeclineEmailText,
  renderDeclineWithReasonEmailText,
  whatsappApprovalBodyVariables,
  whatsappDeclineBodyVariables,
  whatsappDeclineWithReasonBodyVariables,
  type DeclineChannelOutcome,
} from "@/lib/messaging/templates";
import {
  WHATSAPP_ROUND_OUTCOME_TEMPLATE,
  declineReasonText,
  roundLabel,
  roundOutcomeWhatsappVariables,
  type RoundOutcomeMessage,
} from "@/lib/messaging/round-outcome-whatsapp";
import { rejectTagLabel } from "@/lib/reject-tags";
import { appBaseUrl } from "./batch-access";
import { loadDeliveryConfig, type DeliveryConfig } from "./invite-delivery";
import type { Context } from "./context";

type Db = Context["supabase"];
const log = createLogger("media-review-notice");

export type DeclineDeliveryResult = {
  email?: DeclineChannelOutcome;
  whatsapp?: DeclineChannelOutcome;
};

export type MediaReviewNoticeDeliveryResult = DeclineDeliveryResult;

type NoticeContext = {
  name: string;
  interviewTitle: string;
  reason?: string;
  /** Approve shortlist {{2}}: next-round details or "na". */
  nextRoundDetails?: string;
  /** WhatsApp outcome for `next_round_update_utility` ({{2}} context). */
  outcome?: RoundOutcomeMessage;
};

type NoticeCopy = {
  label: string;
  emailSubject: string;
  renderText: (ctx: NoticeContext) => string;
  renderHtml: (ctx: NoticeContext) => string;
  waTemplateName: string;
  waVariables: (ctx: NoticeContext) => string[];
};

const DECLINE_NOTICE: NoticeCopy = {
  label: "decline rejection",
  emailSubject: DECLINE_EMAIL_SUBJECT,
  renderText: ({ name }) => renderDeclineEmailText(name),
  renderHtml: ({ name }) => declineEmailHtml(name),
  waTemplateName: WHATSAPP_ROUND_OUTCOME_TEMPLATE.name,
  waVariables: ({ name }) => whatsappDeclineBodyVariables(name),
};

const DECLINE_NOTICE_WITH_REASON: NoticeCopy = {
  label: "decline rejection with reason",
  emailSubject: DECLINE_WITH_REASON_EMAIL_SUBJECT,
  renderText: ({ name, reason }) => renderDeclineWithReasonEmailText(name, reason ?? ""),
  renderHtml: ({ name, reason }) => declineWithReasonEmailHtml(name, reason ?? ""),
  waTemplateName: WHATSAPP_ROUND_OUTCOME_TEMPLATE.name,
  waVariables: ({ name, reason }) => whatsappDeclineWithReasonBodyVariables(name, reason ?? ""),
};

const APPROVAL_NOTICE: NoticeCopy = {
  label: "approval shortlist",
  emailSubject: APPROVAL_EMAIL_SUBJECT,
  renderText: ({ name, nextRoundDetails }) => renderApprovalEmailText(name, nextRoundDetails),
  renderHtml: ({ name, nextRoundDetails }) => approvalEmailHtml(name, nextRoundDetails),
  waTemplateName: WHATSAPP_ROUND_OUTCOME_TEMPLATE.name,
  waVariables: ({ name, nextRoundDetails }) => whatsappApprovalBodyVariables(name, nextRoundDetails),
};

async function sendNoticeEmail(
  cfg: DeliveryConfig,
  to: string | null | undefined,
  ctx: NoticeContext,
  notice: NoticeCopy,
): Promise<DeclineChannelOutcome> {
  const provider =
    cfg.defaultEmailProvider || (cfg.brevo && !cfg.resend ? "brevo" : "resend");
  const subject = notice.emailSubject;
  const text = notice.renderText(ctx);
  const html = notice.renderHtml(ctx);

  if (!to?.trim()) return { status: "skipped", error: "No email address" };

  if (provider === "brevo") {
    if (!cfg.brevo) return { status: "failed", error: "Brevo is not configured" };
    const r = await sendBrevoEmail({
      apiKey: cfg.brevo.apiKey,
      fromEmail: cfg.brevo.fromEmail,
      fromName: "RESILIENCESOFT",
      toEmail: to,
      toName: ctx.name,
      replyTo: cfg.brevo.replyTo,
      subject,
      html,
      text,
    });
    return { status: r.ok ? "sent" : "failed", error: r.error };
  }

  if (!cfg.resend) return { status: "failed", error: "Resend is not configured" };
  const r = await sendResendEmail({
    apiKey: cfg.resend.apiKey,
    from: cfg.resend.from,
    replyTo: cfg.resend.replyTo,
    to,
    subject,
    text,
    html,
  });
  return { status: r.ok ? "sent" : "failed", error: r.error };
}

async function sendNoticeWhatsapp(
  cfg: DeliveryConfig,
  phoneRaw: string | null | undefined,
  ctx: NoticeContext,
  notice: NoticeCopy,
): Promise<DeclineChannelOutcome> {
  if (!cfg.resilio) return { status: "failed", error: "ResilioHub WhatsApp is not configured" };
  const to = normalizeWhatsappPhone(phoneRaw);
  if (!to) {
    return {
      status: "skipped",
      error: phoneRaw?.trim() ? "Phone needs a country code (e.g. +91…)" : "No phone number",
    };
  }
  const r = await sendResilioTemplate({
    apiKey: cfg.resilio.apiKey,
    baseUrl: cfg.resilio.baseUrl,
    to,
    templateName: notice.waTemplateName,
    bodyVariables: ctx.outcome ? roundOutcomeWhatsappVariables(ctx.name, ctx.outcome) : notice.waVariables(ctx),
  });
  return { status: r.ok ? "sent" : "failed", error: r.error };
}

async function sendMediaReviewNotice(
  supabase: Db,
  sessionId: string,
  organizationId: string,
  notice: NoticeCopy,
  opts?: { reason?: string; rejectTags?: string[] | null; roundNumber?: number; nextRoundDetails?: string },
): Promise<MediaReviewNoticeDeliveryResult> {
  const out: MediaReviewNoticeDeliveryResult = {};
  try {
    const { data: session } = await supabase
      .from("sessions")
      .select("id, candidateId, interview:interviews(title)")
      .eq("id", sessionId)
      .maybeSingle();

    if (!session?.candidateId) {
      const skip: DeclineChannelOutcome = { status: "skipped", error: "No candidate on session" };
      out.email = skip;
      out.whatsapp = skip;
      return out;
    }

    const { data: candidate } = await supabase
      .from("candidates")
      .select("id, name, email, phone")
      .eq("id", session.candidateId)
      .maybeSingle();

    if (!candidate) {
      const skip: DeclineChannelOutcome = { status: "skipped", error: "No candidate on session" };
      out.email = skip;
      out.whatsapp = skip;
      return out;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawTitle = ((session as any).interview?.title as string | undefined) ?? "Interview";
    const interviewTitle = rawTitle.split(" · ")[0] || "Interview";
    const ctx: NoticeContext = {
      name: candidate.name?.trim() || "there",
      interviewTitle,
      reason: opts?.reason,
      nextRoundDetails: opts?.nextRoundDetails,
    };
    if (notice === APPROVAL_NOTICE) {
      ctx.outcome = await shortlistOutcome(supabase, session.candidateId as string);
    } else {
      const tagLabels = (opts?.rejectTags ?? []).map((t) => rejectTagLabel(t));
      ctx.outcome = {
        kind: "declined",
        roundName: roundLabel(opts?.roundNumber ?? 1),
        reason: declineReasonText(opts?.reason, tagLabels),
      };
    }
    const cfg = await loadDeliveryConfig(supabase, organizationId);
    out.email = await sendNoticeEmail(cfg, candidate.email, ctx, notice);
    out.whatsapp = await sendNoticeWhatsapp(cfg, candidate.phone, ctx, notice);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Send failed";
    log.error(`${notice.label} failed`, sessionId, msg);
    const fail: DeclineChannelOutcome = { status: "failed", error: msg };
    if (!out.email) out.email = fail;
    if (!out.whatsapp) out.whatsapp = fail;
  }
  return out;
}

/**
 * Shortlist {{2}} for Round 1: the next round's schedule + join link when it is already set up,
 * otherwise "will share shortly". Best-effort: any lookup problem falls back to "shortly".
 */
async function shortlistOutcome(supabase: Db, candidateId: string): Promise<RoundOutcomeMessage> {
  const base = { kind: "shortlisted" as const, roundName: roundLabel(1), nextRound: roundLabel(2) };
  try {
    const { data: rows } = await supabase
      .from("candidate_rounds")
      .select('id, "roundNumber", kind, "roundTwoId", "aiCandidateId", "expiresAt", "cancelledAt"')
      .eq("candidateId", candidateId)
      .gt("roundNumber", 1)
      .order("roundNumber", { ascending: true });
    const next = (rows ?? []).find((r) => !r.cancelledAt);
    if (!next) return base;
    const named = { ...base, nextRound: roundLabel(next.roundNumber as number) };
    if (next.kind === "manual" && next.roundTwoId) {
      const { data: r2 } = await supabase
        .from("round_two_interviews")
        .select('status, "scheduledAt", "candidateInviteToken"')
        .eq("id", next.roundTwoId as string)
        .maybeSingle();
      const token = (r2?.candidateInviteToken as string | null | undefined)?.trim();
      if (r2 && (r2.status === "scheduled" || r2.status === "live") && r2.scheduledAt && token) {
        return { ...named, meeting: { scheduledAt: r2.scheduledAt as string, link: `${appBaseUrl()}/r2/c/${token}` } };
      }
      return named;
    }
    if (next.kind === "ai" && next.aiCandidateId) {
      const { data: c } = await supabase.from("candidates").select('"inviteToken", "scheduledAt"').eq("id", next.aiCandidateId as string).maybeSingle();
      const token = (c?.inviteToken as string | null | undefined)?.trim();
      if (c?.scheduledAt && token) {
        return { ...named, meeting: { scheduledAt: c.scheduledAt as string, link: `${appBaseUrl()}/i/invite/${token}` } };
      }
    }
    return named;
  } catch (err) {
    log.error("shortlist outcome lookup failed", candidateId, err instanceof Error ? err.message : String(err));
    return base;
  }
}

/**
 * Never throws. WhatsApp-only resend of a scheduled next round's link, using the same approved
 * template as Approve ({{2}} = next-round details + join link). Email is sent by the caller.
 */
export async function sendNextRoundLinkWhatsapp(
  supabase: Db,
  organizationId: string,
  opts: {
    name: string;
    phone: string | null | undefined;
    nextRoundDetails: string;
    /** Scheduled round being re-sent (for the `next_round_update_utility` {{2}} context). */
    round?: { roundNumber: number; scheduledAt: string | null; candidateLink: string };
    /** Say the time changed instead of announcing a shortlist. Needs `round`. */
    rescheduled?: { title: string; note?: string | null };
  },
): Promise<DeclineChannelOutcome> {
  try {
    const cfg = await loadDeliveryConfig(supabase, organizationId);
    return await sendNoticeWhatsapp(
      cfg,
      opts.phone,
      {
        name: opts.name?.trim() || "there",
        interviewTitle: "",
        nextRoundDetails: opts.nextRoundDetails,
        outcome: opts.round && opts.rescheduled
          ? {
              kind: "candidate_rescheduled",
              title: opts.rescheduled.title,
              note: opts.rescheduled.note,
              scheduledAt: opts.round.scheduledAt,
              link: opts.round.candidateLink,
            }
          : opts.round
          ? {
              kind: "shortlisted",
              roundName: roundLabel(opts.round.roundNumber - 1),
              nextRound: roundLabel(opts.round.roundNumber),
              meeting: { scheduledAt: opts.round.scheduledAt, link: opts.round.candidateLink },
            }
          : undefined,
      },
      APPROVAL_NOTICE,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Send failed";
    log.error("next round link whatsapp failed", organizationId, msg);
    return { status: "failed", error: msg };
  }
}

/** Never throws. A panel member's join link, through the same approved `next_round_update_utility` template. */
export async function sendPanelInviteWhatsapp(
  supabase: Db,
  organizationId: string,
  opts: { name: string; phone: string | null | undefined; invite: Extract<RoundOutcomeMessage, { kind: "panel_invite" }> },
): Promise<DeclineChannelOutcome> {
  try {
    const cfg = await loadDeliveryConfig(supabase, organizationId);
    return await sendNoticeWhatsapp(
      cfg,
      opts.phone,
      { name: opts.name, interviewTitle: "", outcome: opts.invite },
      APPROVAL_NOTICE,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Send failed";
    log.error("panel invite whatsapp failed", organizationId, msg);
    return { status: "failed", error: msg };
  }
}

/** Never throws. Best-effort rejection notice after media Decline. */
export async function sendDeclineRejection(
  supabase: Db,
  sessionId: string,
  organizationId: string,
  opts?: { reason?: string | null; rejectTags?: string[] | null; roundNumber?: number },
): Promise<DeclineDeliveryResult> {
  const reason = opts?.reason?.trim() || "";
  const notice = hasDeclineReason(reason) ? DECLINE_NOTICE_WITH_REASON : DECLINE_NOTICE;
  return sendMediaReviewNotice(supabase, sessionId, organizationId, notice, {
    reason: reason || undefined,
    rejectTags: opts?.rejectTags,
    roundNumber: opts?.roundNumber,
  });
}

/** Never throws. Best-effort shortlist notice after media Approve. */
export async function sendApprovalShortlist(
  supabase: Db,
  sessionId: string,
  organizationId: string,
  opts?: { nextRoundDetails?: string },
): Promise<MediaReviewNoticeDeliveryResult> {
  return sendMediaReviewNotice(supabase, sessionId, organizationId, APPROVAL_NOTICE, {
    nextRoundDetails: opts?.nextRoundDetails?.trim() || APPROVAL_NEXT_ROUND_PENDING,
  });
}

/**
 * Never throws. "Send final approval" (all rounds cleared): WhatsApp only, through
 * next_round_update_utility. There is no final-approval email, so none is sent.
 */
export async function sendFinalApprovalWhatsapp(
  supabase: Db,
  organizationId: string,
  opts: { name: string; phone: string | null | undefined },
): Promise<DeclineChannelOutcome> {
  try {
    const cfg = await loadDeliveryConfig(supabase, organizationId);
    return await sendNoticeWhatsapp(
      cfg,
      opts.phone,
      { name: opts.name?.trim() || "there", interviewTitle: "", outcome: { kind: "final_approved" } },
      APPROVAL_NOTICE,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Send failed";
    log.error("final approval whatsapp failed", organizationId, msg);
    return { status: "failed", error: msg };
  }
}
