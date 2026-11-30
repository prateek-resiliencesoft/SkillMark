import { encryptSecret, maskSecret } from "@/lib/messaging/secrets";
import { hasPermission, permissionDeniedMessage } from "../permissions";
import { RESILIO_DEFAULT_BASE_URL } from "@/lib/messaging/providers";
import {
  DEFAULT_TEMPLATES,
  mergeTemplates,
  type TemplateVars,
} from "@/lib/messaging/templates";
import { dispatchOutboundWebhook } from "@/lib/messaging/webhooks";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { appBaseUrl } from "../batch-access";
import {
  deliverCompletionWhatsapp,
  deliverEmail,
  deliverWhatsapp,
  loadDeliveryConfig,
} from "../invite-delivery";
import { isPlatformAdmin } from "../tenant";
import { getOrgMembership, protectedProcedure, router } from "../trpc";
import { assertSafeRemoteUrl } from "@/lib/network-security";

/** Returns true when the caller may manage integration credentials (ADMIN+ or platform admin). */
async function requireOrgRole(
  supabase: Parameters<typeof getOrgMembership>[0],
  organizationId: string,
  userId: string,
  min: "VIEWER" | "ADMIN",
): Promise<boolean> {
  if (await isPlatformAdmin(supabase, userId)) return true;
  const membership = await getOrgMembership(supabase, organizationId, userId, {
    write: min !== "VIEWER",
  });
  if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this organization" });
  const canManage = await hasPermission(supabase, organizationId, userId, "settings.manage", membership.role);
  if (min === "ADMIN" && !canManage) {
    throw new TRPCError({ code: "FORBIDDEN", message: permissionDeniedMessage("settings.manage") });
  }
  return canManage;
}

/** Org-configured outbound destinations must be public HTTPS hosts. */
async function assertSafeOutboundUrl(raw: string, label: string, opts: { baseOnly?: boolean } = {}) {
  try {
    const url = await assertSafeRemoteUrl(raw);
    if (url.username || url.password) throw new Error("URL must not contain credentials");
    if (opts.baseOnly && (url.search || url.hash || raw.includes("?") || raw.includes("#"))) {
      throw new Error("URL must not contain a query string or fragment");
    }
  } catch (err) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${label}: ${err instanceof Error ? err.message : "invalid URL"}`,
    });
  }
}

/** undefined = keep current, "" or null = clear, string = replace. */
const secretInput = z.string().max(500).nullable().optional();

export const integrationRouter = router({
  get: protectedProcedure.input(z.object({ organizationId: z.string() })).query(async ({ ctx, input }) => {
    const canManage = await requireOrgRole(ctx.supabase, input.organizationId, ctx.user.id, "VIEWER");
    const { data: row } = await ctx.supabase
      .from("org_integrations")
      .select("*")
      .eq("organizationId", input.organizationId)
      .maybeSingle();

    return {
      resend: {
        apiKeyHint: maskSecret(row?.resendApiKey),
        from: (row?.resendFrom as string | null) ?? "",
        replyTo: (row?.resendReplyTo as string | null) ?? "",
      },
      brevo: {
        apiKeyHint: maskSecret(row?.brevoApiKey),
        fromEmail: (row?.brevoFromEmail as string | null) ?? "",
        fromName: (row?.brevoFromName as string | null) ?? "",
        replyTo: (row?.brevoReplyTo as string | null) ?? "",
      },
      resilio: {
        apiKeyHint: maskSecret(row?.resilioApiKey),
        baseUrl: (row?.resilioBaseUrl as string | null) ?? RESILIO_DEFAULT_BASE_URL,
        templateName: (row?.resilioTemplateName as string | null) ?? "",
        completionTemplateName: (row?.resilioCompletionTemplateName as string | null) ?? "",
        templateLanguage: (row?.resilioTemplateLanguage as string | null) ?? "en",
      },
      defaultEmailProvider: ((row?.defaultEmailProvider as string | null) ?? "resend") as "resend" | "brevo",
      defaultWhatsappProvider: ((row?.defaultWhatsappProvider as string | null) ?? "resilio") as "resilio",
      outboundWebhook: {
        url: (row?.outboundWebhookUrl as string | null) ?? "",
        secretHint: maskSecret(row?.outboundWebhookSecret),
        events: (row?.outboundWebhookEvents as string[]) ?? ["candidate.invited", "session.started", "session.completed"],
      },
      inboundWebhook: {
        // The inbound secret alone authorizes candidate creation + invites: admins only.
        secret: canManage ? ((row?.inboundWebhookSecret as string | null) ?? "") : "",
        secretHint: maskSecret(row?.inboundWebhookSecret),
        configured: !!row?.inboundWebhookSecret,
        endpointUrl: `${appBaseUrl()}/api/webhooks/candidates`,
      },
      templates: mergeTemplates(row?.messageTemplates),
      defaults: DEFAULT_TEMPLATES,
      appUrl: appBaseUrl(),
    };
  }),

  save: protectedProcedure
    .input(
      z.object({
        organizationId: z.string(),
        resendApiKey: secretInput,
        resendFrom: z.string().max(200).optional(),
        resendReplyTo: z.string().max(200).optional(),
        brevoApiKey: secretInput,
        brevoFromEmail: z.string().max(200).optional().or(z.literal("")),
        brevoFromName: z.string().max(100).optional().or(z.literal("")),
        brevoReplyTo: z.string().max(200).optional().or(z.literal("")),
        resilioApiKey: secretInput,
        resilioBaseUrl: z.string().url().max(200).optional().or(z.literal("")),
        resilioTemplateName: z.string().max(200).optional(),
        resilioCompletionTemplateName: z.string().max(200).optional(),
        resilioTemplateLanguage: z.string().max(10).optional(),
        defaultEmailProvider: z.enum(["resend", "brevo"]).optional(),
        defaultWhatsappProvider: z.enum(["resilio"]).optional(),
        outboundWebhookUrl: z.string().url().max(500).optional().or(z.literal("")),
        outboundWebhookSecret: secretInput,
        outboundWebhookEvents: z.array(z.string()).optional(),
        inboundWebhookSecret: z.string().max(200).optional().or(z.literal("")),
        templates: z
          .object({
            emailSubject: z.string().max(300),
            emailBody: z.string().max(10_000),
            whatsappBody: z.string().max(10_000).optional(),
          })
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgRole(ctx.supabase, input.organizationId, ctx.user.id, "ADMIN");

      if (input.outboundWebhookUrl?.trim()) {
        await assertSafeOutboundUrl(input.outboundWebhookUrl.trim(), "Outbound webhook URL");
      }
      if (input.resilioBaseUrl?.trim()) {
        await assertSafeOutboundUrl(input.resilioBaseUrl.trim(), "ResilioHub base URL", { baseOnly: true });
      }

      const patch: Record<string, unknown> = { organizationId: input.organizationId };
      const secret = (v: string | null | undefined) => (v === undefined ? undefined : v ? encryptSecret(v.trim()) : null);

      const resendKey = secret(input.resendApiKey);
      const brevoKey = secret(input.brevoApiKey);
      const resilioKey = secret(input.resilioApiKey);
      const webhookSecret = secret(input.outboundWebhookSecret);

      if (resendKey !== undefined) patch.resendApiKey = resendKey;
      if (brevoKey !== undefined) patch.brevoApiKey = brevoKey;
      if (resilioKey !== undefined) patch.resilioApiKey = resilioKey;
      if (webhookSecret !== undefined) patch.outboundWebhookSecret = webhookSecret;

      if (input.resendFrom !== undefined) patch.resendFrom = input.resendFrom.trim() || null;
      if (input.resendReplyTo !== undefined) patch.resendReplyTo = input.resendReplyTo.trim() || null;

      if (input.brevoFromEmail !== undefined) patch.brevoFromEmail = input.brevoFromEmail.trim() || null;
      if (input.brevoFromName !== undefined) patch.brevoFromName = input.brevoFromName.trim() || null;
      if (input.brevoReplyTo !== undefined) patch.brevoReplyTo = input.brevoReplyTo.trim() || null;

      if (input.resilioBaseUrl !== undefined) patch.resilioBaseUrl = input.resilioBaseUrl.trim() || null;
      if (input.resilioTemplateName !== undefined) patch.resilioTemplateName = input.resilioTemplateName.trim() || null;
      if (input.resilioCompletionTemplateName !== undefined) {
        patch.resilioCompletionTemplateName = input.resilioCompletionTemplateName.trim() || null;
      }
      if (input.resilioTemplateLanguage !== undefined) patch.resilioTemplateLanguage = input.resilioTemplateLanguage.trim() || null;

      if (input.defaultEmailProvider !== undefined) patch.defaultEmailProvider = input.defaultEmailProvider;
      if (input.defaultWhatsappProvider !== undefined) patch.defaultWhatsappProvider = input.defaultWhatsappProvider;

      if (input.outboundWebhookUrl !== undefined) patch.outboundWebhookUrl = input.outboundWebhookUrl.trim() || null;
      if (input.outboundWebhookEvents !== undefined) patch.outboundWebhookEvents = input.outboundWebhookEvents;

      if (input.inboundWebhookSecret !== undefined) {
        patch.inboundWebhookSecret = input.inboundWebhookSecret.trim() || null;
      }

      if (input.templates) patch.messageTemplates = input.templates;

      const { error } = await ctx.supabase.from("org_integrations").upsert(patch, { onConflict: "organizationId" });
      if (error) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error.message });
      return { ok: true };
    }),

  sendTest: protectedProcedure
    .input(
      z.object({
        organizationId: z.string(),
        channel: z.enum(["email", "whatsapp"]),
        provider: z.enum(["resend", "brevo", "resilio"]).optional(),
        /** WhatsApp only: invite = interview_invite, completion = interview_completed */
        whatsappTemplate: z.enum(["invite", "completion"]).optional().default("invite"),
        to: z.string().min(3).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgRole(ctx.supabase, input.organizationId, ctx.user.id, "ADMIN");
      const cfg = await loadDeliveryConfig(ctx.supabase, input.organizationId);
      const displayName = ctx.user.email?.split("@")[0] ?? "Test User";
      const vars: TemplateVars = {
        name: displayName,
        interviewTitle: "Sample Interview",
        organization: cfg.organizationName,
        link: `${appBaseUrl()}/i/invite/test-link`,
        duration: "20 minutes",
        batchName: "Test batch",
        scheduleNotice: "You may start at your convenience.",
      };

      if (input.channel === "email") {
        const r = await deliverEmail(
          cfg,
          input.to.trim(),
          vars,
          undefined,
          input.provider as "resend" | "brevo" | undefined,
        );
        if (r.status !== "sent") throw new TRPCError({ code: "BAD_REQUEST", message: r.error ?? "Send failed" });
        return { ok: true, provider: r.provider };
      }

      const phone = input.to.replace(/[^\d+]/g, "");
      if (input.whatsappTemplate === "completion") {
        const r = await deliverCompletionWhatsapp(cfg, phone, {
          recipientName: displayName,
          candidateName: "Priya Sharma",
          interviewTitle: "Sample Interview",
          organization: cfg.organizationName,
          link: `${appBaseUrl()}/interviews/test/results?session=test`,
        });
        if (r.status !== "sent") throw new TRPCError({ code: "BAD_REQUEST", message: r.error ?? "Send failed" });
        return { ok: true, provider: r.provider, template: cfg.resilio?.completionTemplateName };
      }

      const r = await deliverWhatsapp(cfg, phone, vars);
      if (r.status !== "sent") throw new TRPCError({ code: "BAD_REQUEST", message: r.error ?? "Send failed" });
      return { ok: true, provider: r.provider, template: cfg.resilio?.templateName };
    }),

  testOutboundWebhook: protectedProcedure
    .input(
      z.object({
        organizationId: z.string(),
        event: z.enum(["candidate.invited", "session.started", "session.completed"]).default("candidate.invited"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireOrgRole(ctx.supabase, input.organizationId, ctx.user.id, "ADMIN");
      const cfg = await loadDeliveryConfig(ctx.supabase, input.organizationId);
      if (!cfg.outboundWebhook?.url) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Outbound webhook URL is not configured" });
      }
      await assertSafeOutboundUrl(cfg.outboundWebhook.url, "Outbound webhook URL");
      const result = await dispatchOutboundWebhook({
        url: cfg.outboundWebhook.url,
        secret: cfg.outboundWebhook.secret,
        event: input.event,
        organizationId: input.organizationId,
        subscribedEvents: cfg.outboundWebhook.events,
        data: {
          test: true,
          candidateName: ctx.user.email?.split("@")[0] ?? "Test Candidate",
          interviewTitle: "Sample Interview",
          message: "ResilienceSoft Interview outbound webhook test ping",
        },
      });
      if (result.skipped) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Event ${input.event} is not in your subscribed events`,
        });
      }
      if (!result.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: result.error ?? "Webhook delivery failed",
        });
      }
      return { ok: true, status: result.status };
    }),
});
