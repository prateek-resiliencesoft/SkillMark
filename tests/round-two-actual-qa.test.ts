import assert from "node:assert/strict";
import test from "node:test";
import {
  computePlannedTracking,
  computeQaOverview,
  mergeQaEvaluation,
  normalizeActualQuestions,
} from "../src/lib/round-two/actual-qa";
import { roundTwoToReportData } from "../src/lib/round-two/pdf-report";
import { panelSpeakerLabel } from "../src/lib/round-two/speaker-names";
import type { QuestionPlanItem, RoundTwoReport } from "../src/lib/round-two/types";

test("panelSpeakerLabel resolves actual panelist names and avoids generic Interviewer", () => {
  const parts = [
    { userId: "u1", name: "Asha Rao", email: "asha@acme.com", role: "host", status: "joined" },
    { userId: "u2", name: "Vikram", email: "panelist+u2@guest.invalid", role: "interviewer", status: "accepted" },
  ];
  assert.equal(panelSpeakerLabel(parts, "user:u1", "Interviewer"), "Asha Rao");
  assert.equal(panelSpeakerLabel(parts, "user:u2", null), "Vikram");
  assert.equal(panelSpeakerLabel(parts, "part:panel:1:0", "Interviewer"), "Asha Rao / Vikram");
  assert.equal(panelSpeakerLabel([parts[0]], "part:panel:1:0", null), "Asha Rao");
  assert.equal(panelSpeakerLabel([], "part:panel:1:0", "Interviewer"), "Panelist");
});

test("Actual Q&A tracking tracks asked, reworded, unplanned, and unanswered questions", () => {
  const plan: QuestionPlanItem[] = [
    { id: "p1", text: "Explain Riverpod state management", category: "technical" },
    { id: "p2", text: "Explain Flutter isolates", category: "technical" },
    { id: "p3", text: "Explain widget lifecycle", category: "technical" },
  ];

  const extracted = normalizeActualQuestions(
    [
      {
        id: "qa-1",
        question: "Explain Riverpod state management",
        askedBy: "Asha Rao",
        questionType: "technical",
        source: "generated",
        linkedPlanId: "p1",
        candidateAnswer: "Riverpod uses providers outside the widget tree.",
        answerStatus: "answered",
        confidence: "high",
      },
      {
        id: "qa-2",
        question: "What is the difference between ref.watch and ref.read?",
        askedBy: "Vikram",
        questionType: "follow_up",
        source: "unplanned",
        linkedPlanId: null,
        candidateAnswer: "ref.watch rebuilds while ref.read reads once.",
        answerStatus: "answered",
        confidence: "high",
      },
      {
        id: "qa-3",
        question: "How does widget lifecycle work in production?",
        askedBy: "Asha Rao",
        questionType: "technical",
        source: "generated",
        linkedPlanId: "p3",
        candidateAnswer: "",
        answerStatus: "unanswered",
        confidence: "medium",
      },
    ],
    plan,
  );

  const tracking = computePlannedTracking(plan, extracted);
  assert.deepEqual(
    tracking.map((t) => [t.planId, t.status]),
    [
      ["p1", "asked"],
      ["p2", "not_asked"],
      ["p3", "asked_differently"],
    ],
  );

  const merged = mergeQaEvaluation(extracted, [
    { id: "qa-1", score: 8.5, answerSummary: "Clear explanation", evidence: "Riverpod uses providers" },
    { id: "qa-2", score: 9, answerSummary: "Accurate distinction" },
    { id: "qa-3", score: 7, answerSummary: "No answer captured" },
  ]);
  assert.equal(merged[0].score, 8.5);
  assert.equal(merged[1].score, 9);
  assert.equal(merged[2].score, 0); // unanswered must never get a guessed score

  const overview = computeQaOverview(merged, tracking);
  assert.deepEqual(overview, {
    totalActual: 3,
    answered: 2,
    partial: 0,
    unanswered: 1,
    plannedAsked: 2,
    plannedTotal: 3,
  });
});

test("roundTwoToReportData maps Round 2 report for PDF export", () => {
  const report: RoundTwoReport = {
    summary: "Strong technical round.",
    recommendation: "yes",
    confidence: 0.85,
    overallScore: 8.2,
    strengths: ["Clear React knowledge"],
    concerns: [],
    questions: [
      {
        id: "qa-1",
        question: "Explain hooks",
        askedBy: "Asha Rao",
        candidateAnswer: "Hooks manage state and effects.",
        answerSummary: "Good answer",
        answerStatus: "answered",
        score: 8,
      },
      {
        id: "qa-2",
        question: "Should be excluded",
        answerSummary: "",
        score: 0,
        excluded: true,
      },
    ],
    round1Comparison: { consistency: "consistent", notes: [], contradictions: [] },
    style: { round1: null, round2: null, notes: [] },
    panel: [],
    generatedAt: "2026-12-22T00:00:00.000Z",
  };

  const pdfData = roundTwoToReportData({
    round: { title: "Round 2 · Frontend", status: "ended", createdAt: "2026-12-22T00:00:00.000Z", durationMin: 45 },
    candidate: { name: "Riya", email: "riya@example.com" },
    report,
    transcript: [
      { id: "t1", speakerRole: "interviewer", speakerName: "Asha Rao", text: "Explain hooks", startMs: 5000 },
      { id: "t2", speakerRole: "candidate", speakerName: "Candidate", text: "Hooks manage state.", startMs: 12000 },
    ],
  });

  assert.equal(pdfData.participantName, "Riya");
  assert.equal(pdfData.questions.length, 1);
  assert.match(pdfData.questions[0].question, /Asha Rao/);
  assert.equal(pdfData.transcript[0].role, "Asha Rao");
  assert.equal(pdfData.transcript[1].role, "USER");
});
