"use client";

import { RecommendationBadge } from "@/components/round-two/status-badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  CRITERION_NOTE_MAX,
  MARK_LABELS,
  RUBRIC_HINTS,
  SCORECARD_AUTOSAVE_MS,
  agreementLabel,
  buildRubricComparison,
  draftSignature,
  sanitizeCriterionNotes,
  sanitizeRubricScores,
  scorecardProgress,
  type PanelCard,
  type RubricComparisonRow,
  type ScorecardDraft,
} from "@/lib/round-two/scorecard";
import {
  RECOMMENDATIONS,
  RECOMMENDATION_LABELS,
  ROUND2_RUBRIC,
  type LiveScoring,
  type Recommendation,
} from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Loader2,
  NotebookPen,
  Pencil,
  Quote,
  RefreshCw,
  Sparkles,
  Star,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type AiRubric = (LiveScoring & { at?: string }) | null | undefined;
export type ScorecardLayout = "stacked" | "wide";

const RUBRIC: readonly string[] = ROUND2_RUBRIC;

const REC_TONE: Record<string, string> = {
  strong_no: "border-red-600 bg-red-600 text-white",
  no: "border-red-600/80 bg-red-600/90 text-white",
  lean_no: "border-amber-600 bg-amber-500 text-white",
  lean_yes: "border-emerald-600 bg-emerald-500 text-white",
  yes: "border-emerald-600 bg-emerald-600 text-white",
  strong_yes: "border-emerald-700 bg-emerald-700 text-white",
};

function timeOf(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function ScorePill({ score, tone = "ai", size = "sm" }: { score: number | null | undefined; tone?: "ai" | "you"; size?: "sm" | "lg" }) {
  return (
    <span
      className={cn(
        "inline-flex items-baseline gap-0.5 rounded-md px-1.5 py-0.5 font-semibold tabular-nums",
        size === "lg" ? "text-base" : "text-xs",
        score == null
          ? "bg-muted text-muted-foreground"
          : tone === "ai"
            ? "bg-primary/10 text-primary"
            : "bg-foreground text-background",
      )}
    >
      {score ?? "—"}
      <span className="text-[10px] font-normal opacity-70">/5</span>
    </span>
  );
}

/** AI side of one criterion: suggested mark, why, and the verified candidate quote. */
function AiEvidence({
  ai,
  onUse,
  used,
}: {
  ai: RubricComparisonRow["ai"];
  onUse?: (score: number) => void;
  used?: boolean;
}) {
  if (!ai || ai.score == null) {
    return (
      <div className="rounded-lg border border-dashed bg-muted/20 p-2.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5 font-medium">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> AI analysis
        </div>
        <p className="mt-1">{ai?.reason || "Not enough evidence yet for this criterion."}</p>
      </div>
    );
  }
  return (
    <div className="rounded-lg border bg-primary/[0.03] p-2.5 text-xs">
      <div className="flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden />
        <span className="font-medium">AI suggests</span>
        <ScorePill score={ai.score} />
        <span className="text-[10px] text-muted-foreground">{MARK_LABELS[ai.score]}</span>
        {onUse && (
          <Button
            type="button"
            variant={used ? "secondary" : "outline"}
            size="sm"
            className="ml-auto h-6 px-2 text-[11px]"
            onClick={() => onUse(ai.score as number)}
            disabled={used}
          >
            {used ? "Applied" : `Use ${ai.score}`}
          </Button>
        )}
      </div>
      {ai.reason && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-muted-foreground">
          <li>{ai.reason}</li>
        </ul>
      )}
      {ai.evidence && (
        <blockquote className="mt-1.5 flex gap-1.5 border-l-2 border-primary/40 pl-2 italic text-muted-foreground">
          <Quote className="mt-0.5 h-3 w-3 shrink-0 not-italic" aria-hidden />
          <span>
            “{ai.evidence}”
            {ai.verified === false && <span className="ml-1 not-italic text-amber-700 dark:text-amber-400">(not found in transcript)</span>}
          </span>
        </blockquote>
      )}
    </div>
  );
}

function MarkPicker({ criterion, value, onChange, disabled }: { criterion: string; value: number | undefined; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={`Your mark for ${criterion}`} className="grid grid-cols-5 gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          title={MARK_LABELS[n]}
          disabled={disabled}
          onClick={() => onChange(n)}
          className={cn(
            "flex h-9 flex-col items-center justify-center rounded-md border text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
            value === n ? "border-primary bg-primary text-primary-foreground shadow-sm" : "bg-background hover:bg-muted",
          )}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

function SaveStatus({ status, savedAt }: { status: "idle" | "dirty" | "saving" | "saved" | "error"; savedAt: string | null }) {
  if (status === "saving") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Saving…
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-destructive" aria-live="polite">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden /> Not saved
      </span>
    );
  }
  if (status === "dirty") return <span className="text-xs text-muted-foreground">Unsaved changes</span>;
  if (status === "saved" && savedAt) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
        <Cloud className="h-3.5 w-3.5" aria-hidden /> Draft saved {timeOf(savedAt)}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">Drafts save automatically</span>;
}

function draftFrom(initial: Record<string, unknown> | null | undefined): ScorecardDraft {
  return {
    scores: sanitizeRubricScores(initial?.scores),
    criterionNotes: sanitizeCriterionNotes(initial?.criterionNotes),
    recommendation: ((initial?.recommendation as Recommendation | null) ?? null) || null,
    overallRating: typeof initial?.overallRating === "number" ? (initial.overallRating as number) : null,
    strengths: (initial?.strengths as string) ?? "",
    concerns: (initial?.concerns as string) ?? "",
    comments: (initial?.comments as string) ?? "",
  };
}

/**
 * Interviewer scorecard beside the AI analysis. Drafts autosave 2 s after the
 * last change; submitting is explicit and needs a recommendation. Once
 * submitted it shows your marks vs the AI's; "Edit" re-opens it.
 */
export function RoundTwoScorecard({
  roundTwoId,
  initial,
  aiScores,
  layout = "stacked",
  canRefreshAi = false,
  readOnly = false,
}: {
  roundTwoId: string;
  initial: Record<string, unknown> | null | undefined;
  aiScores?: AiRubric;
  layout?: ScorecardLayout;
  /** Live round: show "refresh AI scores". */
  canRefreshAi?: boolean;
  /** Observers: no editing. */
  readOnly?: boolean;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [draft, setDraft] = useState<ScorecardDraft>(() => draftFrom(initial));
  const [submittedAt, setSubmittedAt] = useState<string | null>(() => (initial?.submittedAt as string | null) ?? null);
  const [editing, setEditing] = useState(() => !initial?.submittedAt);
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(Object.keys(sanitizeCriterionNotes(initial?.criterionNotes)).map((k) => [k, true])),
  );
  const [status, setStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error">(() => (initial?.updatedAt ? "saved" : "idle"));
  const [savedAt, setSavedAt] = useState<string | null>(() => (initial?.updatedAt as string | null) ?? null);
  const [submitting, setSubmitting] = useState(false);

  const sig = draftSignature(draft);
  const savedSig = useRef(sig);
  const latest = useRef({ draft, sig });
  latest.current = { draft, sig };
  const inflight = useRef(false);
  const again = useRef(false);
  const autosaveOn = !readOnly && !submittedAt;
  const autosaveRef = useRef(autosaveOn);
  autosaveRef.current = autosaveOn;

  const payloadOf = useCallback(
    (d: ScorecardDraft, submit: boolean) => ({
      id: roundTwoId,
      scores: d.scores,
      criterionNotes: sanitizeCriterionNotes(d.criterionNotes),
      recommendation: d.recommendation,
      overallRating: d.overallRating,
      strengths: d.strengths,
      concerns: d.concerns,
      comments: d.comments,
      submit,
    }),
    [roundTwoId],
  );

  const patchCache = useCallback(
    (d: ScorecardDraft, at: string, submitted: string | null) => {
      utils.roundTwo.get.setData({ id: roundTwoId }, (old) =>
        old
          ? {
              ...old,
              myScorecard: {
                ...(old.myScorecard ?? {}),
                ...payloadOf(d, false),
                updatedAt: at,
                submittedAt: submitted,
              } as typeof old.myScorecard,
            }
          : old,
      );
    },
    [payloadOf, roundTwoId, utils.roundTwo.get],
  );

  const saveDraft = useCallback(async () => {
    if (inflight.current) {
      again.current = true;
      return;
    }
    const { draft: d, sig: s } = latest.current;
    if (s === savedSig.current) return;
    inflight.current = true;
    setStatus("saving");
    try {
      const res = await utils.client.roundTwo.saveScorecard.mutate(payloadOf(d, false));
      savedSig.current = s;
      setSavedAt(res.savedAt);
      setStatus(latest.current.sig === s ? "saved" : "dirty");
      patchCache(d, res.savedAt, res.submittedAt ?? null);
    } catch {
      setStatus("error");
    } finally {
      inflight.current = false;
      if (again.current) {
        again.current = false;
        if (autosaveRef.current) void saveDraft();
      }
    }
  }, [patchCache, payloadOf, utils.client]);

  // 2 s autosave for drafts (never for a submitted scorecard: edits there are re-submitted explicitly).
  useEffect(() => {
    if (!autosaveOn || sig === savedSig.current) return;
    setStatus("dirty");
    const t = setTimeout(() => void saveDraft(), SCORECARD_AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [sig, autosaveOn, saveDraft]);

  // Leaving the tab / page with unsaved draft changes: save them once.
  useEffect(
    () => () => {
      if (autosaveRef.current && latest.current.sig !== savedSig.current && !inflight.current) {
        void utils.client.roundTwo.saveScorecard.mutate(payloadOf(latest.current.draft, false)).catch(() => undefined);
      }
    },
    [payloadOf, utils.client],
  );

  const submit = async () => {
    if (!draft.recommendation) return;
    setSubmitting(true);
    try {
      const res = await utils.client.roundTwo.saveScorecard.mutate(payloadOf(draft, true));
      savedSig.current = sig;
      setSavedAt(res.savedAt);
      setSubmittedAt(res.submittedAt ?? res.savedAt);
      setStatus("saved");
      setEditing(false);
      patchCache(draft, res.savedAt, res.submittedAt ?? res.savedAt);
      toast({ title: submittedAt ? "Scorecard updated" : "Scorecard submitted", description: "It goes into the round 2 report." });
      void utils.roundTwo.get.invalidate({ id: roundTwoId });
    } catch (err) {
      toast({ title: "Couldn't submit", description: err instanceof Error ? err.message : "Try again", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const rows = useMemo(() => buildRubricComparison([{ name: "You", ...draft }], aiScores), [draft, aiScores]);
  const progress = scorecardProgress(draft);
  const set = (patch: Partial<ScorecardDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const wide = layout === "wide";
  const disabled = readOnly || !editing;

  const refresh = trpc.roundTwo.scoreLive.useMutation({
    onSuccess: () => void utils.roundTwo.live.invalidate({ id: roundTwoId }),
    onError: (err) => toast({ title: "AI scores", description: err.message, variant: "destructive" }),
  });

  if (submittedAt && !editing) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-600/30 bg-emerald-600/5 p-3 text-sm">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
          <span className="font-medium">Scorecard submitted</span>
          <span className="text-xs text-muted-foreground">{timeOf(submittedAt)}</span>
          <RecommendationBadge value={draft.recommendation} />
          {!readOnly && (
            <Button variant="outline" size="sm" className="ml-auto h-7" onClick={() => setEditing(true)}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
          )}
        </div>
        <RubricComparison rows={rows} layout={layout} ai={aiScores} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          The AI&apos;s marks are suggestions from this round&apos;s transcript — you decide. Score independently: other
          panelists&apos; scorecards stay hidden until you submit yours.
        </p>
        {canRefreshAi && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => refresh.mutate({ id: roundTwoId })}
            disabled={refresh.isLoading}
          >
            {refresh.isLoading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
            Refresh AI
          </Button>
        )}
      </div>
      {aiScores?.at && <p className="-mt-2 text-[11px] text-muted-foreground">AI analysis updated {timeOf(aiScores.at)} · confidence {Math.round((aiScores.confidence ?? 0) * 100)}%</p>}

      <div className={cn(wide ? "divide-y rounded-xl border" : "space-y-3")}>
        {rows.map((row) => {
          const c = row.criterion;
          const mine = draft.scores[c];
          const note = draft.criterionNotes[c] ?? "";
          const showNote = openNotes[c] || !!note;
          return (
            <section
              key={c}
              aria-label={c}
              className={cn(wide ? "grid gap-4 p-4 md:grid-cols-2" : "space-y-2 rounded-xl border bg-card p-3 shadow-sm")}
            >
              <div className={cn("space-y-2", wide && "md:order-1")}>
                <div>
                  <div className="text-sm font-semibold">{c}</div>
                  {RUBRIC_HINTS[c] && <p className="text-[11px] text-muted-foreground">{RUBRIC_HINTS[c]}</p>}
                </div>
                <AiEvidence ai={row.ai} used={row.ai?.score != null && mine === row.ai.score} onUse={disabled ? undefined : (n) => set({ scores: { ...draft.scores, [c]: n } })} />
              </div>
              <div className={cn("space-y-2", wide && "md:order-2 md:pt-9")}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">Your mark</span>
                  <span className="text-muted-foreground">{mine ? MARK_LABELS[mine] : "Not marked"}</span>
                </div>
                <MarkPicker criterion={c} value={mine} disabled={disabled} onChange={(n) => set({ scores: { ...draft.scores, [c]: n } })} />
                {showNote ? (
                  <div>
                    <Textarea
                      value={note}
                      disabled={disabled}
                      maxLength={CRITERION_NOTE_MAX}
                      rows={2}
                      placeholder={`Why this mark for ${c.toLowerCase()}?`}
                      aria-label={`Your note for ${c}`}
                      className="text-sm"
                      onChange={(e) => set({ criterionNotes: { ...draft.criterionNotes, [c]: e.target.value } })}
                    />
                    {note.length > CRITERION_NOTE_MAX * 0.8 && (
                      <p className="mt-0.5 text-right text-[10px] text-muted-foreground">
                        {note.length}/{CRITERION_NOTE_MAX}
                      </p>
                    )}
                  </div>
                ) : (
                  !disabled && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => setOpenNotes((o) => ({ ...o, [c]: true }))}
                    >
                      <NotebookPen className="h-3.5 w-3.5" aria-hidden /> Add note
                    </button>
                  )
                )}
              </div>
            </section>
          );
        })}
      </div>

      <section aria-label="Overall" className={cn("rounded-xl border bg-card p-3 shadow-sm", wide && "grid gap-4 p-4 md:grid-cols-2")}>
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center gap-1.5 font-medium">
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden /> AI overall
          </div>
          {aiScores ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {aiScores.recommendation ? <RecommendationBadge value={aiScores.recommendation} /> : <span className="text-muted-foreground">Too early to recommend</span>}
                <span className="text-muted-foreground">confidence {Math.round((aiScores.confidence ?? 0) * 100)}%</span>
              </div>
              {aiScores.summary && <p className="text-muted-foreground">{aiScores.summary}</p>}
            </>
          ) : (
            <p className="text-muted-foreground">AI suggestions appear after a few answers (about once a minute).</p>
          )}
        </div>
        <div className={cn("space-y-3", !wide && "mt-3 border-t pt-3")}>
          <div>
            <div className="mb-1 text-xs font-medium">Overall rating</div>
            <div className="flex gap-0.5" role="radiogroup" aria-label="Overall rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={draft.overallRating === n}
                  aria-label={`${n} of 5`}
                  disabled={disabled}
                  onClick={() => set({ overallRating: n })}
                  className="rounded p-0.5 hover:bg-muted disabled:opacity-60"
                >
                  <Star className={cn("h-6 w-6", draft.overallRating != null && n <= draft.overallRating ? "fill-amber-400 text-amber-400" : "text-muted-foreground")} />
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1 text-xs font-medium">
              Recommendation <span className="font-normal text-muted-foreground">(required to submit)</span>
            </div>
            <div className={cn("grid grid-cols-3 gap-1", wide && "lg:grid-cols-6")} role="radiogroup" aria-label="Recommendation">
              {RECOMMENDATIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={draft.recommendation === r}
                  disabled={disabled}
                  onClick={() => set({ recommendation: r })}
                  className={cn(
                    "rounded-md border px-1.5 py-1.5 text-xs transition-colors disabled:opacity-60",
                    draft.recommendation === r ? REC_TONE[r] : "bg-background hover:bg-muted",
                  )}
                >
                  {RECOMMENDATION_LABELS[r]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className={cn("grid gap-3", wide && "md:grid-cols-2")}>
        <label className="space-y-1 text-xs font-medium">
          <span>Strengths</span>
          <Textarea value={draft.strengths} disabled={disabled} onChange={(e) => set({ strengths: e.target.value })} rows={3} maxLength={3000} placeholder="What stood out" className="text-sm font-normal" />
        </label>
        <label className="space-y-1 text-xs font-medium">
          <span>Concerns</span>
          <Textarea value={draft.concerns} disabled={disabled} onChange={(e) => set({ concerns: e.target.value })} rows={3} maxLength={3000} placeholder="Gaps or risks" className="text-sm font-normal" />
        </label>
        <label className={cn("space-y-1 text-xs font-medium", wide && "md:col-span-2")}>
          <span>Overall notes</span>
          <Textarea value={draft.comments} disabled={disabled} onChange={(e) => set({ comments: e.target.value })} rows={3} maxLength={6000} placeholder="Anything else for the hiring decision" className="text-sm font-normal" />
        </label>
      </div>

      {!readOnly && (
        <div className="sticky bottom-0 -mx-3 flex flex-wrap items-center gap-2 border-t bg-card/95 px-3 py-2 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <div className="min-w-0 flex-1">
            {submittedAt ? <span className="text-xs text-muted-foreground">Editing your submitted scorecard</span> : <SaveStatus status={status} savedAt={savedAt} />}
            <div className="text-[11px] text-muted-foreground">
              {progress.scored}/{progress.total} criteria marked{progress.hasRecommendation ? "" : " · pick a recommendation"}
            </div>
          </div>
          {submittedAt && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(draftFrom(initial));
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          )}
          {status === "error" && !submittedAt && (
            <Button variant="outline" size="sm" onClick={() => void saveDraft()}>
              Retry save
            </Button>
          )}
          <Button size="sm" disabled={submitting || !draft.recommendation} onClick={() => void submit()}>
            {submitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />}
            {submittedAt ? "Update submission" : "Submit scorecard"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Panel marks vs the last live AI suggestion, per criterion (1-5). */
export function RubricComparison({
  rows,
  layout = "wide",
  ai,
}: {
  rows: RubricComparisonRow[];
  layout?: ScorecardLayout;
  ai?: AiRubric;
}) {
  const people = rows[0]?.panel.map((p) => p.name) ?? [];
  if (layout === "stacked") {
    return (
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.criterion} className="rounded-xl border bg-card p-3 text-xs shadow-sm">
            <div className="mb-1.5 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{r.criterion}</span>
              <span className="text-muted-foreground">AI</span>
              <ScorePill score={r.ai?.score ?? null} />
              <span className="text-muted-foreground">Panel</span>
              <ScorePill score={r.panelAvg} tone="you" />
              <AgreementTag delta={r.delta} />
            </div>
            {r.ai?.reason && <p className="text-muted-foreground">AI: {r.ai.reason}</p>}
            {r.panel.filter((p) => p.note).map((p) => (
              <p key={p.name} className="mt-1">
                <span className="font-medium">{p.name}:</span> {p.note}
              </p>
            ))}
          </div>
        ))}
        {ai?.recommendation && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            AI overall <RecommendationBadge value={ai.recommendation} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Criterion</th>
            <th className="px-3 py-2 font-medium">AI analysis (live)</th>
            {people.map((n) => (
              <th key={n} className="px-3 py-2 font-medium">
                {n}
              </th>
            ))}
            {people.length > 1 && <th className="px-3 py-2 font-medium">Panel avg</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.criterion} className="border-t align-top">
              <td className="px-3 py-2.5">
                <div className="font-medium">{r.criterion}</div>
                <AgreementTag delta={r.delta} />
              </td>
              <td className="max-w-[320px] px-3 py-2.5 text-xs">
                <ScorePill score={r.ai?.score ?? null} />
                {r.ai?.reason && <p className="mt-1 text-muted-foreground">{r.ai.reason}</p>}
                {r.ai?.evidence && <p className="mt-1 italic text-muted-foreground">“{r.ai.evidence}”</p>}
              </td>
              {r.panel.map((p) => (
                <td key={p.name} className="max-w-[260px] px-3 py-2.5 text-xs">
                  <ScorePill score={p.score} tone="you" />
                  {p.note && <p className="mt-1 whitespace-pre-wrap">{p.note}</p>}
                </td>
              ))}
              {people.length > 1 && (
                <td className="px-3 py-2.5">
                  <ScorePill score={r.panelAvg} tone="you" />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AgreementTag({ delta }: { delta: number | null }) {
  const a = agreementLabel(delta);
  if (!a) return null;
  return (
    <span
      className={cn(
        "mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-medium",
        a === "aligned" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
      )}
    >
      {a === "aligned" ? "Matches AI" : a === "higher" ? `Panel +${delta}` : `Panel ${delta}`}
    </span>
  );
}

/** Submitted panel scorecards vs the last live AI rubric (interview page / report). */
export function PanelVsAi({ cards, ai, layout = "wide" }: { cards: PanelCard[]; ai: AiRubric; layout?: ScorecardLayout }) {
  const rows = useMemo(() => buildRubricComparison(cards, ai), [cards, ai]);
  if (!cards.length && !ai) return null;
  return <RubricComparison rows={rows} layout={layout} ai={ai} />;
}

export { RUBRIC as SCORECARD_RUBRIC };
