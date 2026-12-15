"use client";

/**
 * Round 2 result: AI marks and interviewer marks side by side, both editable,
 * plus a 50/50 combined score (PANEL_WEIGHT).
 */
import { Button } from "@/components/ui/button";
import {
  PANEL_WEIGHT,
  applyAiRubricOverrides,
  buildRubricComparison,
  combinedMark,
  headlineCombinedMark,
  sanitizeRubricScores,
  type PanelCard,
} from "@/lib/round-two/scorecard";
import { ROUND2_RUBRIC, type LiveScoring, type Recommendation } from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const MARKS = [1, 2, 3, 4, 5] as const;

function MarkSelect({
  value,
  onChange,
  disabled,
  label,
  tone,
}: {
  value: number | null;
  onChange: (n: number | null) => void;
  disabled?: boolean;
  label: string;
  tone: "ai" | "you";
}) {
  return (
    <select
      aria-label={label}
      disabled={disabled}
      value={value ?? ""}
      onChange={(e) => {
        const v = e.target.value;
        onChange(v === "" ? null : Number(v));
      }}
      className={cn(
        "h-8 rounded-md border bg-background px-2 text-sm font-semibold tabular-nums",
        tone === "ai" ? "border-primary/40 text-primary" : "border-foreground/40",
        disabled && "opacity-60",
      )}
    >
      <option value="">—</option>
      {MARKS.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
}

export function EditableCombinedMarks({
  roundTwoId,
  cards,
  ai,
  aiOverrides: initialOverrides = {},
  myScores: initialMyScores = {},
  mySubmitted,
  canEdit,
  myName = "You",
}: {
  roundTwoId: string;
  cards: PanelCard[];
  ai: (LiveScoring & { at?: string }) | null | undefined;
  aiOverrides?: Record<string, number>;
  myScores?: Record<string, number>;
  mySubmitted?: boolean;
  canEdit: boolean;
  myName?: string;
}) {
  const utils = trpc.useUtils();
  const [overrides, setOverrides] = useState(() => sanitizeRubricScores(initialOverrides));
  const [mine, setMine] = useState(() => sanitizeRubricScores(initialMyScores));
  const [aiStatus, setAiStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [panelStatus, setPanelStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    setOverrides(sanitizeRubricScores(initialOverrides));
  }, [initialOverrides]);
  useEffect(() => {
    setMine(sanitizeRubricScores(initialMyScores));
  }, [initialMyScores]);

  const effectiveAi = useMemo(() => applyAiRubricOverrides(ai ?? null, overrides), [ai, overrides]);

  const displayCards = useMemo(() => {
    const others = cards.filter((c) => c.name !== myName);
    return [{ name: myName, scores: mine }, ...others];
  }, [cards, mine, myName]);

  const rows = useMemo(() => buildRubricComparison(displayCards, effectiveAi), [displayCards, effectiveAi]);
  const combined = headlineCombinedMark(rows);
  const panelAvg =
    rows.map((r) => r.panelAvg).filter((n): n is number => n != null).length > 0
      ? Math.round(
          (rows.map((r) => r.panelAvg).filter((n): n is number => n != null).reduce((a, b) => a + b, 0) /
            rows.filter((r) => r.panelAvg != null).length) *
            10,
        ) / 10
      : null;
  const aiAvg =
    rows.map((r) => r.ai?.score).filter((n): n is number => n != null).length > 0
      ? Math.round(
          (rows.map((r) => r.ai?.score).filter((n): n is number => n != null).reduce((a, b) => a + b, 0) /
            rows.filter((r) => r.ai?.score != null).length) *
            10,
        ) / 10
      : null;

  const aiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistAi = useCallback(
    async (next: Record<string, number>) => {
      setAiStatus("saving");
      try {
        await utils.client.roundTwo.saveAiRubricOverrides.mutate({ id: roundTwoId, overrides: next });
        setAiStatus("saved");
        void utils.roundTwo.get.invalidate({ id: roundTwoId });
      } catch {
        setAiStatus("error");
      }
    },
    [roundTwoId, utils.client.roundTwo.saveAiRubricOverrides, utils.roundTwo.get],
  );

  const persistPanel = useCallback(
    async (nextScores: Record<string, number>) => {
      setPanelStatus("saving");
      try {
        const get = await utils.roundTwo.get.fetch({ id: roundTwoId });
        const sc = (get?.myScorecard ?? {}) as Record<string, unknown>;
        const recommendation = (sc.recommendation as Recommendation | null) ?? null;
        const wantSubmit = !!(sc.submittedAt || mySubmitted) && !!recommendation;
        await utils.client.roundTwo.saveScorecard.mutate({
          id: roundTwoId,
          scores: nextScores,
          criterionNotes: (sc.criterionNotes as Record<string, string>) ?? {},
          recommendation,
          overallRating: (sc.overallRating as number | null) ?? null,
          strengths: (sc.strengths as string) ?? "",
          concerns: (sc.concerns as string) ?? "",
          comments: (sc.comments as string) ?? "",
          submit: wantSubmit,
        });
        setPanelStatus("saved");
        void utils.roundTwo.get.invalidate({ id: roundTwoId });
      } catch {
        setPanelStatus("error");
      }
    },
    [mySubmitted, roundTwoId, utils.client.roundTwo.saveScorecard, utils.roundTwo.get],
  );

  const onAiChange = (criterion: string, score: number | null) => {
    if (!canEdit) return;
    setOverrides((prev) => {
      const next = { ...prev };
      if (score == null) delete next[criterion];
      else next[criterion] = score;
      if (aiTimer.current) clearTimeout(aiTimer.current);
      aiTimer.current = setTimeout(() => void persistAi(next), 600);
      return next;
    });
  };

  const onMineChange = (criterion: string, score: number | null) => {
    if (!canEdit) return;
    setMine((prev) => {
      const next = { ...prev };
      if (score == null) delete next[criterion];
      else next[criterion] = score;
      if (panelTimer.current) clearTimeout(panelTimer.current);
      panelTimer.current = setTimeout(() => void persistPanel(next), 600);
      return next;
    });
  };

  const statusLine = (s: typeof aiStatus) =>
    s === "saving" ? (
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> Saving…
      </span>
    ) : s === "saved" ? (
      <span className="text-[11px] text-muted-foreground">Saved</span>
    ) : s === "error" ? (
      <span className="text-[11px] text-destructive">Save failed</span>
    ) : null;

  if (!cards.length && !ai && !canEdit) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-4 rounded-xl border bg-muted/20 px-4 py-3">
        <div>
          <p className="text-[11px] text-muted-foreground">Panel avg</p>
          <p className="text-xl font-semibold tabular-nums">{panelAvg ?? "—"}
            <span className="text-xs font-normal text-muted-foreground">/5</span>
          </p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">AI avg</p>
          <p className="text-xl font-semibold tabular-nums text-primary">
            {aiAvg ?? "—"}
            <span className="text-xs font-normal text-muted-foreground">/5</span>
          </p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">
            Combined ({Math.round(PANEL_WEIGHT * 100)}/{Math.round((1 - PANEL_WEIGHT) * 100)})
          </p>
          <p className="text-xl font-semibold tabular-nums">
            {combined ?? "—"}
            <span className="text-xs font-normal text-muted-foreground">/5</span>
          </p>
        </div>
        <div className="ml-auto flex flex-col items-end gap-0.5">
          {statusLine(aiStatus)}
          {statusLine(panelStatus)}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[480px] text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Criterion</th>
              <th className="px-3 py-2 font-medium">AI</th>
              <th className="px-3 py-2 font-medium">{myName}</th>
              <th className="px-3 py-2 font-medium">Combined</th>
            </tr>
          </thead>
          <tbody>
            {ROUND2_RUBRIC.map((criterion) => {
              const row = rows.find((r) => r.criterion === criterion)!;
              const myScore = mine[criterion] ?? null;
              const aiScore = row.ai?.score ?? null;
              const comb = combinedMark(row.panelAvg, aiScore);
              return (
                <tr key={criterion} className="border-t">
                  <td className="px-3 py-2.5 font-medium">{criterion}</td>
                  <td className="px-3 py-2.5">
                    {canEdit ? (
                      <MarkSelect
                        label={`AI mark for ${criterion}`}
                        value={overrides[criterion] ?? aiScore}
                        onChange={(n) => onAiChange(criterion, n)}
                        tone="ai"
                      />
                    ) : (
                      <span className="font-semibold tabular-nums text-primary">{aiScore ?? "—"}</span>
                    )}
                    {row.ai?.reason && !canEdit && (
                      <p className="mt-1 max-w-[220px] text-xs text-muted-foreground">{row.ai.reason}</p>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {canEdit ? (
                      <MarkSelect
                        label={`Your mark for ${criterion}`}
                        value={myScore}
                        onChange={(n) => onMineChange(criterion, n)}
                        tone="you"
                      />
                    ) : (
                      <span className="font-semibold tabular-nums">{myScore ?? row.panelAvg ?? "—"}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-semibold tabular-nums">{comb ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <p className="text-xs text-muted-foreground">
          Change AI or your marks anytime — they save automatically. Re-analyse refreshes AI from the transcript and clears AI overrides.
        </p>
      )}

      {!canEdit && Object.keys(overrides).length > 0 && (
        <p className="text-xs text-muted-foreground">AI marks include manager overrides.</p>
      )}

      {/* Keep a way to reset AI overrides without full re-analyse */}
      {canEdit && Object.keys(overrides).length > 0 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setOverrides({});
            void persistAi({});
          }}
        >
          Clear AI overrides
        </Button>
      )}
    </div>
  );
}
