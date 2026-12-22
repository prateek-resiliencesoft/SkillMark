import type { DeviceInfo } from "@/lib/device-info";
import type { Recommendation as ReportRecommendation, ReportData } from "@/lib/report-data";
import type { Recommendation, RoundTwoReport } from "./types";

function mapRecommendation(rec: Recommendation | null | undefined): ReportRecommendation | null {
  if (!rec) return null;
  if (rec === "strong_yes" || rec === "yes") return "hire";
  if (rec === "lean_yes" || rec === "lean_no") return "maybe";
  if (rec === "no" || rec === "strong_no") return "no";
  return null;
}

function formatOffset(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function roundTwoToReportData(input: {
  round: {
    title: string;
    status: string;
    createdAt: string;
    durationMin: number;
    candidateDevice?: DeviceInfo | null;
  };
  candidate: { name?: string | null; email?: string | null } | null | undefined;
  report: RoundTwoReport;
  transcript?: Array<{ id?: string; speakerRole?: string; speakerName?: string | null; text?: string; startMs?: number }>;
}): ReportData {
  const { round, candidate, report, transcript = [] } = input;
  const activeQuestions = report.questions.filter((q) => !q.excluded);
  const scoredQuestions = activeQuestions.filter((q) => q.answerStatus !== "unanswered");
  const avgQ =
    scoredQuestions.length > 0
      ? Math.round((scoredQuestions.reduce((acc, q) => acc + q.score, 0) / scoredQuestions.length) * 10) / 10
      : null;

  const criteria = (report.criteriaEvaluations ?? []).map((c) => ({
    name: c.name,
    score: c.score ?? 0,
    reasoning: c.reasoning,
  }));
  const avgSkills =
    criteria.length > 0
      ? Math.round((criteria.reduce((acc, c) => acc + c.score, 0) / criteria.length) * 10) / 10
      : null;

  const coding = (report.codeEvaluations ?? []).map((c) => ({
    label: c.snippetLabel,
    language: c.language ?? null,
    question: c.question || null,
    score: c.score ?? 0,
    evaluation: c.evaluation,
  }));
  const avgCoding =
    coding.length > 0
      ? Math.round((coding.reduce((acc, c) => acc + c.score, 0) / coding.length) * 10) / 10
      : null;

  return {
    title: round.title,
    participantName: candidate?.name?.trim() || "Candidate",
    participantEmail: candidate?.email ?? null,
    avatarUrl: null,
    status: round.status,
    createdAt: round.createdAt,
    linkExpiresAt: null,
    objective: null,
    language: null,
    durationMinutes: round.durationMin ?? null,
    overallScore: report.overallScore,
    scoreDistribution: {
      questions: avgQ,
      skills: avgSkills,
      coding: avgCoding,
      source: avgQ != null ? "questions" : avgSkills != null ? "criteria" : null,
    },
    recommendation: mapRecommendation(report.recommendation),
    summary: report.summary,
    criteria,
    questions: activeQuestions.map((q, idx) => ({
      index: idx + 1,
      question: q.askedBy ? `${q.question} (Asked by ${q.askedBy})` : q.question,
      score: q.answerStatus === "unanswered" ? null : q.score,
      excludeFromScore: q.answerStatus === "unanswered",
      evaluation: [q.answerSummary, q.evidence ? `Evidence: "${q.evidence}"` : ""].filter(Boolean).join(" "),
      highlights: q.highlights ?? [],
      improvements: q.improvements ?? [],
      answerExcerpt: q.candidateAnswer || q.answerSummary || null,
    })),
    coding,
    questionsAnswered: activeQuestions.filter((q) => q.answerStatus !== "unanswered").length,
    questionsScored: scoredQuestions.length,
    strengths: report.strengths,
    concerns: report.concerns,
    keyInsights: report.keyInsights ?? [],
    themes: report.themes ?? [],
    integrity: [],
    integrityStrikes: 0,
    maxStrikes: 0,
    disqualified: false,
    device: round.candidateDevice ?? null,
    transcript: transcript.map((t, i) => ({
      id: t.id || String(i),
      role: t.speakerRole === "candidate" ? "USER" : t.speakerName || "Panelist",
      content: t.text ?? "",
      timestamp: formatOffset(t.startMs),
    })),
  };
}
