"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import type { QaAnswerStatus, QaQuestionType, QuestionSource, RoundTwoReportQuestion } from "@/lib/round-two/types";
import { trpc } from "@/lib/trpc/client";
import { GitMerge, Plus, RefreshCw, Scissors, Trash2 } from "lucide-react";
import { useState } from "react";

export function ActualQaEditor({
  roundTwoId,
  initial,
  onDone,
}: {
  roundTwoId: string;
  initial: RoundTwoReportQuestion[];
  onDone: () => void;
}) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const [items, setItems] = useState<RoundTwoReportQuestion[]>(() =>
    initial.map((q, i) => ({
      ...q,
      id: q.id || `qa-${i + 1}`,
      askedBy: q.askedBy || "Panelist",
      questionType: q.questionType || "technical",
      source: q.source || "unplanned",
      answerStatus: q.answerStatus || "answered",
      candidateAnswer: q.candidateAnswer ?? q.answerSummary ?? "",
    })),
  );

  const save = trpc.roundTwo.updateActualQuestions.useMutation({
    onSuccess: () => {
      toast({ title: "Actual Q&A saved", description: "Regenerating scores from the verified questions." });
      void utils.roundTwo.get.invalidate({ id: roundTwoId });
      onDone();
    },
    onError: (err) => toast({ title: "Could not save Q&A", description: err.message, variant: "destructive" }),
  });

  const update = (idx: number, patch: Partial<RoundTwoReportQuestion>) => {
    setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const split = (idx: number) => {
    const q = items[idx];
    const nextItem: RoundTwoReportQuestion = {
      id: `qa-${Date.now()}-${idx}`,
      question: "",
      answerSummary: "",
      score: 0,
      askedBy: q.askedBy || "Panelist",
      questionType: q.questionType || "follow_up",
      source: "unplanned",
      answerStatus: "answered",
      candidateAnswer: "",
    };
    setItems((prev) => [...prev.slice(0, idx + 1), nextItem, ...prev.slice(idx + 1)]);
  };

  const mergeWithNext = (idx: number) => {
    if (idx >= items.length - 1) return;
    const a = items[idx];
    const b = items[idx + 1];
    const merged: RoundTwoReportQuestion = {
      ...a,
      question: [a.question, b.question].filter(Boolean).join(" / "),
      candidateAnswer: [a.candidateAnswer, b.candidateAnswer].filter(Boolean).join("\n"),
    };
    setItems((prev) => [...prev.slice(0, idx), merged, ...prev.slice(idx + 2)]);
  };

  const addMissing = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `qa-${Date.now()}`,
        question: "",
        answerSummary: "",
        score: 0,
        askedBy: "Panelist",
        questionType: "technical",
        source: "unplanned",
        answerStatus: "answered",
        candidateAnswer: "",
      },
    ]);
  };

  const submit = (regenerate: boolean) => {
    const valid = items.filter((q) => q.question.trim().length > 0);
    if (!valid.length) {
      toast({ title: "Add at least one question", variant: "destructive" });
      return;
    }
    save.mutate({
      id: roundTwoId,
      regenerate,
      questions: valid.map((q) => ({
        ...q,
        question: q.question.trim(),
        candidateAnswer: q.candidateAnswer ?? "",
      })),
    });
  };

  return (
    <div className="space-y-3">
      {items.map((q, i) => (
        <div key={q.id || i} className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="tabular-nums">
                Q{i + 1}
              </Badge>
              <select
                value={q.questionType || "technical"}
                onChange={(e) => update(i, { questionType: e.target.value as QaQuestionType })}
                className="h-7 rounded border bg-background px-2 text-xs"
                aria-label="Question type"
              >
                <option value="technical">Technical</option>
                <option value="follow_up">Follow-up</option>
                <option value="behavioral">Behavioral</option>
                <option value="hr">HR</option>
              </select>
              <select
                value={q.source || "unplanned"}
                onChange={(e) => update(i, { source: e.target.value as QuestionSource })}
                className="h-7 rounded border bg-background px-2 text-xs"
                aria-label="Question source"
              >
                <option value="generated">AI generated</option>
                <option value="unplanned">Unplanned</option>
              </select>
              <select
                value={q.answerStatus || "answered"}
                onChange={(e) => update(i, { answerStatus: e.target.value as QaAnswerStatus })}
                className="h-7 rounded border bg-background px-2 text-xs"
                aria-label="Answer status"
              >
                <option value="answered">Answered</option>
                <option value="partial">Partial</option>
                <option value="unanswered">Unanswered</option>
              </select>
              <Input
                value={q.askedBy || ""}
                onChange={(e) => update(i, { askedBy: e.target.value })}
                placeholder="Asked by (name)"
                className="h-7 w-36 text-xs"
              />
            </div>
            <div className="flex items-center gap-1">
              <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => split(i)} title="Split into another question">
                <Scissors className="mr-1 h-3 w-3" /> Split
              </Button>
              {i < items.length - 1 && (
                <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => mergeWithNext(i)} title="Merge with next question">
                  <GitMerge className="mr-1 h-3 w-3" /> Merge
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                onClick={() => update(i, { excluded: !q.excluded })}
                title={q.excluded ? "Restore question" : "Mark as not actually asked"}
              >
                <Trash2 className="mr-1 h-3 w-3" /> {q.excluded ? "Restore" : "Not asked"}
              </Button>
            </div>
          </div>
          {q.excluded ? (
            <p className="text-xs italic text-muted-foreground">Marked as not actually asked — excluded from scoring.</p>
          ) : (
            <div className="grid gap-2">
              <Input
                value={q.question}
                onChange={(e) => update(i, { question: e.target.value })}
                placeholder="Actual question asked"
                className="text-sm"
              />
              <Textarea
                value={q.candidateAnswer ?? ""}
                onChange={(e) => update(i, { candidateAnswer: e.target.value })}
                placeholder="Candidate's actual answer"
                rows={2}
                className="text-xs"
              />
            </div>
          )}
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button type="button" size="sm" variant="outline" onClick={addMissing}>
          <Plus className="mr-1.5 h-3.5 w-3.5" /> Add missing question
        </Button>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={save.isLoading}>
            Cancel
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => submit(false)} disabled={save.isLoading}>
            Save Q&amp;A
          </Button>
          <Button type="button" size="sm" onClick={() => submit(true)} disabled={save.isLoading}>
            <RefreshCw className={save.isLoading ? "mr-1.5 h-3.5 w-3.5 animate-spin" : "mr-1.5 h-3.5 w-3.5"} />
            Save &amp; Regenerate Scores
          </Button>
        </div>
      </div>
    </div>
  );
}
