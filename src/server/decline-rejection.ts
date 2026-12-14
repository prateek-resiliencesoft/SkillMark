import "server-only";
import { createLogger } from "@/lib/logger";
import { sendBrevoEmail, sendResendEmail, sendResilioTemplate } from "@/lib/messaging/providers";
import {
  APPROVAL_NEXT_ROUND_PENDING,
  DECLINE_EMAIL_SUBJECT,
  DECLINE_WITH_REASON_EMAIL_SUBJECT,
  WHATSAPP_NEXT_ROUND_UPDATE_META_TEMPLATE,
  WHATSAPP_DECLINE_META_TEMPLATE,
  WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE,
  roundUpdateEmailHtml,
  roundUpdateEmailSubject,
  declineEmailHtml,
  declineWithReasonEmailHtml,
  hasDeclineReason,
  normalizeWhatsappPhone,
  renderRoundUpdateEmailText,
  renderDeclineEmailText,
  renderDeclineWithReasonEmailText,
  whatsappRoundUpdateBodyVariables,
  type RoundOutcome,
  whatsappDeclineBodyVariables,
  whatsappDeclineWithReasonBodyVariables,
  type DeclineChannelOutcome,
} from "@/lib/messaging/templates";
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
  waTemplateName: WHATSAPP_DECLINE_META_TEMPLATE.name,
  waVariables: ({ name }) => whatsappDeclineBodyVariables(name),
};

const DECLINE_NOTICE_WITH_REASON: NoticeCopy = {
  label: "decline rejection with reason",
  emailSubject: DECLINE_WITH_REASON_EMAIL_SUBJECT,
  renderText: ({ name, reason }) => renderDeclineWithReasonEmailText(name, reason ?? ""),
  renderHtml: ({ name, reason }) => declineWithReasonEmailHtml(name, reason ?? ""),
  waTemplateName: WHATSAPP_DECLINE_WITH_REASON_META_TEMPLATE.name,
  waVariables: ({ name, reason }) => whatsappDeclineWithReasonBodyVariables(name, reason ?? ""),
};

/** Media review decides Round 1, so the shortlist notice always says "cleared Round 1". */
const approvalOutcome = (nextRoundDetails?: string): RoundOutcome => ({
  kind: "passed",
  roundNumber: 1,
  detailsText: nextRoundDetails,
});

const APPROVAL_NOTICE: NoticeCopy = {
  label: "approval shortlist",
  emailSubject: roundUpdateEmailSubject(approvalOutcome()),
  renderText: ({ name, nextRoundDetails }) => renderRoundUpdateEmailText(name, approvalOutcome(nextRoundDetails)),
  renderHtml: ({ name, nextRoundDetails }) => roundUpdateEmailHtml(name, approvalOutcome(nextRoundDetails)),
  waTemplateName: WHATSAPP_NEXT_ROUND_UPDATE_META_TEMPLATE.name,
  waVariables: ({ name, nextRoundDetails }) =>
    whatsappRoundUpdateBodyVariables(name, approvalOutcome(nextRoundDetails)),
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
    bodyVariables: notice.waVariables(ctx),
  });
  return { status: r.ok ? "sent" : "failed", error: r.error };
}

async function sendMediaReviewNotice(
  supabase: Db,
  sessionId: string,
  organizationId: string,
  notice: NoticeCopy,
  opts?: { reason?: string; nextRoundDetails?: string },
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
 * Never throws. WhatsApp-only resend of a scheduled next round's link via `next_round_update`
 * ({{2}} "cleared Round N", {{3}} the details + join link). Email is sent by the caller.
 */
export async function sendNextRoundLinkWhatsapp(
  supabase: Db,
  organizationId: string,
  opts: { name: string; phone: string | null | undefined; clearedRound: number; nextRoundDetails: string },
): Promise<DeclineChannelOutcome> {
  const notice: NoticeCopy = {
    ...APPROVAL_NOTICE,
    waVariables: ({ name, nextRoundDetails }) =>
      whatsappRoundUpdateBodyVariables(name, {
        kind: "passed",
        roundNumber: opts.clearedRound,
        detailsText: nextRoundDetails,
      }),
  };
  try {
    const cfg = await loadDeliveryConfig(supabase, organizationId);
    return await sendNoticeWhatsapp(
      cfg,
      opts.phone,
      { name: opts.name?.trim() || "there", interviewTitle: "", nextRoundDetails: opts.nextRoundDetails },
      notice,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Send failed";
    log.error("next round link whatsapp failed", organizationId, msg);
    return { status: "failed", error: msg };
  }
}

/** Never throws. Best-effort rejection notice after media Decline. */
export async function sendDeclineRejection(
  supabase: Db,
  sessionId: string,
  organizationId: string,
  opts?: { reason?: string | null },
): Promise<DeclineDeliveryResult> {
  const reason = opts?.reason?.trim() || "";
  const notice = hasDeclineReason(reason) ? DECLINE_NOTICE_WITH_REASON : DECLINE_NOTICE;
  return sendMediaReviewNotice(supabase, sessionId, organizationId, notice, {
    reason: reason || undefined,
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
