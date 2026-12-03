/**
 * Server-only writer for per-session error logs. Best-effort: never throws,
 * so logging can't break the interview it is describing.
 */
import { createLogger } from "@/lib/logger";
import { errorSignature, inferAiErrorFields, sanitizeContext, redactSecrets, type SessionErrorEntry } from "@/lib/session-error-log";

const log = createLogger("session-error-log");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function reopenResolvedGroups(signatures: string[]): Promise<void> {
  if (!signatures.length) return;
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin");
    const { error } = await supabaseAdmin
      .from("error_log_groups")
      .update({ status: "open", resolvedAt: null, updatedAt: new Date().toISOString() })
      .in("signature", signatures)
      .eq("status", "resolved");
    if (error) log.warn(`Could not reopen error groups: ${error.message}`);
  } catch {
    /* ignore */
  }
}

/** Best-effort triage & resolved-group reopen for Round 2 / standalone AI failures stored outside session_error_logs. */
export async function recordAiFailureSignal(opts: {
  id?: string | null;
  flow: string;
  err: unknown;
  sourcePrefix?: string;
  organizationId?: string | null;
}): Promise<void> {
  try {
    const fields = inferAiErrorFields(opts.flow, opts.err, opts.sourcePrefix ?? "ai_runs");
    const { enqueueErrorLogTriage } = await import("@/lib/bug-triage/enqueue");
    await Promise.all([
      enqueueErrorLogTriage([
        {
          id: opts.id ?? null,
          organizationId: opts.organizationId ?? null,
          category: fields.category,
          severity: fields.severity,
          source: fields.source,
          message: fields.message,
          signature: fields.signature,
        },
      ]),
      reopenResolvedGroups([fields.signature]),
    ]);
  } catch {
    /* best-effort telemetry */
  }
}

/**
 * `reopenGroups: false` for candidate-browser reports: anyone holding a session can
 * write those, so they must not flip platform-wide resolved error groups back open.
 */
export async function recordSessionErrors(
  entries: SessionErrorEntry[],
  opts: { reopenGroups?: boolean } = {},
): Promise<void> {
  const rows = entries
    .filter((e) => e.sessionId && UUID_RE.test(e.sessionId))
    .map((e) => {
      const message = redactSecrets(e.message, 1000);
      const source = e.source.slice(0, 100);
      return {
        sessionId: e.sessionId,
        category: e.category,
        severity: e.severity,
        source,
        message,
        signature: errorSignature({ category: e.category, source, message }),
        status: e.status ?? null,
        code: e.code ? String(e.code).slice(0, 64) : null,
        context: sanitizeContext(e.context ?? {}),
      };
    });
  if (!rows.length) return;
  try {
    const { supabaseAdmin } = await import("@/lib/supabase/admin");
    const { data: inserted, error } = await supabaseAdmin.from("session_error_logs").insert(rows).select("id, sessionId, category, severity, source, message, signature");
    if (error) {
      log.warn(`Could not store session error log: ${error.message}`);
      return;
    }
    void import("@/lib/bug-triage/enqueue")
      .then(({ enqueueErrorLogTriage }) =>
        enqueueErrorLogTriage(
          (inserted ?? rows).map((r, i) => ({
            id: (r as { id?: string }).id ?? null,
            sessionId: r.sessionId ?? rows[i]?.sessionId,
            category: r.category ?? rows[i]?.category,
            severity: r.severity ?? rows[i]?.severity,
            source: r.source ?? rows[i]?.source,
            message: r.message ?? rows[i]?.message,
            signature: (r as { signature?: string }).signature ?? rows[i]?.signature,
          })),
        ),
      )
      .catch(() => {});
    if (opts.reopenGroups === false) return;
    // A group marked resolved that errors again goes back to open.
    const signatures = Array.from(new Set(rows.map((r) => r.signature)));
    const { error: reopenError } = await supabaseAdmin
      .from("error_log_groups")
      .update({ status: "open", resolvedAt: null, updatedAt: new Date().toISOString() })
      .in("signature", signatures)
      .eq("status", "resolved");
    if (reopenError) log.warn(`Could not reopen error groups: ${reopenError.message}`);
  } catch (err) {
    log.warn(`Could not store session error log: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function recordSessionError(entry: SessionErrorEntry, opts?: { reopenGroups?: boolean }): Promise<void> {
  return recordSessionErrors([entry], opts);
}

type FailoverLike = {
  failures?: { provider: string; source: "org" | "env"; keyIndex: number; status?: number; message: string; at: string }[];
  served?: { provider: string; source: "org" | "env"; keyIndex: number; failover: boolean } | null;
};

/**
 * Log the per-key failures of one AI call (from FailoverProvider) plus the
 * final error if the call failed outright. Records key SOURCE only (org/env).
 */
export async function recordAiCallErrors(opts: {
  sessionId?: string | null;
  provider: unknown;
  source: string;
  category?: "ai" | "report" | "tts_stt";
  finalError?: unknown;
}): Promise<void> {
  const { sessionId, provider, source } = opts;
  if (!sessionId) return;
  const { entryFromError } = await import("@/lib/session-error-log");
  const p = (provider ?? {}) as FailoverLike;
  const served = p.served ?? null;
  const entries: SessionErrorEntry[] = (p.failures ?? []).map((f, i, all) => {
    const recovered = !!served || i < all.length - 1;
    const err = Object.assign(new Error(f.message), { status: f.status });
    return entryFromError(sessionId, err, {
      category: opts.category ?? "ai",
      source,
      severity: recovered ? "warning" : "error",
      context: {
        provider: f.provider,
        keySource: f.source,
        keySlot: f.keyIndex + 1,
        failover: recovered,
        recoveredBy: served ? `${served.provider} (${served.source} key #${served.keyIndex + 1})` : null,
      },
    });
  });
  if (opts.finalError) {
    entries.push(
      entryFromError(sessionId, opts.finalError, {
        category: opts.category ?? "ai",
        source,
        severity: "critical",
        context: { stage: "final", keysTried: (p.failures ?? []).length },
      }),
    );
  }
  await recordSessionErrors(entries);
}
