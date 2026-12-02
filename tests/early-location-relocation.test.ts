import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildInterviewerPrompt } from "@/lib/ai/prompts/interviewer";
import { buildSummaryPrompt } from "@/lib/ai/prompts/summary";
import { findEarlyAnswerForQuestion, nextAskableQuestionIndex } from "@/lib/question-conditions";
import { findQuestionMessageIndex, mergeQuestionEvaluations } from "@/lib/question-report";
import { buildReportData, findAnswerExcerpt } from "@/lib/report-data";
import { buildPostMoveInstruction, isCompleteSpokenQuestion, spokenTurnAskedQuestion } from "@/lib/voice/question-progress";
import {
  candidateFactsPromptBlock,
  earlyAnsweredQuestions,
  emptyLedger,
  extractCandidateFacts,
  extractCandidateLocation,
  extractCandidateLocationFromHistory,
  looksLikeReask,
  recordAnswer,
  relocationConfirmationLine,
  relocationGuidanceForQuestion,
  relocationTransitionInstruction,
  screeningTopic,
} from "@/lib/voice/answered-ledger";

const AYAN_INTRO =
  "Hi Sarah, my name is Ayan Chakraborty, I am from Bilaspur, Chhattisgarh. " +
  "I started my career as a freelance content writer in 2021 when I joined a company named Cleracon. " +
  "It's an Israel-based company. Then I joined another company called BlinkTrip. " +
  "It's a flight booking company based in Mumbai. In July, I left that job.";

describe("location extraction and false-positive guards", () => {
  it("extracts Bilaspur from Ayan's intro without being fooled by company locations", () => {
    const loc = extractCandidateLocation(AYAN_INTRO);
    assert.ok(loc);
    assert.equal(loc.city, "Bilaspur");
    assert.equal(loc.full, "Bilaspur, Chhattisgarh");
    assert.match(loc.snippet, /Bilaspur, Chhattisgarh/);
  });

  it("prioritizes current residence over earlier origin", () => {
    const loc = extractCandidateLocationFromHistory([
      "I am from Bilaspur, Chhattisgarh.",
      "Currently I am living in Pune and working remotely.",
    ]);
    assert.ok(loc);
    assert.equal(loc.city, "Pune");
    assert.equal(loc.isCurrent, true);
  });

  it("ignores non-place phrases and company locations", () => {
    assert.equal(extractCandidateLocation("I am from a marketing background and left in July."), null);
    assert.equal(extractCandidateLocation("I joined a flight booking company based in Mumbai."), null);
    assert.equal(extractCandidateLocation("I am in my final year of college."), null);
  });

  it("supports Hinglish and name-first residence statements", () => {
    const loc1 = extractCandidateLocation("Main Bilaspur se hoon aur copywriting karta hoon.");
    assert.equal(loc1?.city, "Bilaspur");
    const loc2 = extractCandidateLocation("Abhi main Pune mein rehta hoon.");
    assert.equal(loc2?.city, "Pune");
    assert.equal(loc2?.isCurrent, true);
    const loc3 = extractCandidateLocation("Hi, I'm Ayan Chakraborty from Bilaspur, Chhattisgarh.");
    assert.equal(loc3?.city, "Bilaspur");
  });
});

describe("early direct answers skip future location/screening questions", () => {
  const questions = [
    { text: "Please introduce yourself and walk us through your experience.", skipIf: null },
    { text: "Where do you currently live?", skipIf: null },
    {
      text: "Which city are you based in?",
      skipIf: { answerContainsAny: ["live", "living", "location", "city", "based in"], reason: "Covered in intro" },
    },
    { text: "What is your current CTC?", skipIf: null },
    { text: "We want you to relocate to Bilaspur", skipIf: null },
  ];

  it("classifies location vs relocation cleanly", () => {
    assert.equal(screeningTopic("Where do you currently live?"), "location");
    assert.equal(screeningTopic("We want you to relocate to Bilaspur"), "relocation");
    assert.equal(screeningTopic("Are you willing to relocate to Bilaspur?"), "relocation");
    assert.equal(screeningTopic("Are you comfortable moving to Bilaspur?"), "relocation");
    assert.equal(screeningTopic("Can you work from Bilaspur?"), "relocation");
    assert.equal(screeningTopic("Can you work from home?"), null);
  });

  it("locks direct location questions even without skipIf keywords, but leaves relocation for confirmation", () => {
    const locked = earlyAnsweredQuestions(AYAN_INTRO, questions, 0, () => false);
    assert.deepEqual(locked, [1, 2]);
  });

  it("nextAskableQuestionIndex skips manual and bank location questions covered in intro", () => {
    const nextIdx = nextAskableQuestionIndex(questions, 1, [AYAN_INTRO]);
    assert.equal(nextIdx, 3);
  });

  it("findEarlyAnswerForQuestion extracts the relevant sentence even from a long intro", () => {
    const longIntro =
      "Hello Sarah, I started my career in 2021 writing listicles and blog posts for digital agencies, " +
      "managed social media calendars, newsletters, Quora and Reddit threads across multiple niches for clients. " +
      "I am currently based in Bilaspur, Chhattisgarh.";
    const hit = findEarlyAnswerForQuestion({ text: "Where do you live?" }, [longIntro]);
    assert.ok(hit);
    assert.match(hit.snippet, /Bilaspur, Chhattisgarh/);
  });
});

describe("relocation question adapts when candidate already lives in target city", () => {
  it("returns same_city when manual question asks to relocate to Bilaspur", () => {
    const guidance = relocationGuidanceForQuestion(
      { text: "We want you to relocate to Bilaspur" },
      [AYAN_INTRO],
    );
    assert.ok(guidance);
    assert.equal(guidance.kind, "same_city");
    assert.equal(guidance.candidateCity, "Bilaspur");
    const instr = relocationTransitionInstruction(guidance, 5, 11, "We want you to relocate to Bilaspur");
    assert.match(instr, /DO NOT ask this question verbatim/i);
    assert.match(instr, /live in Bilaspur/i);
    assert.match(instr, /relocation won't be an issue/i);
  });

  it("handles Hinglish and Chinese confirmation phrasing", () => {
    assert.match(relocationConfirmationLine("Bilaspur", false, true), /Bilaspur mein rehte hain/);
    assert.match(relocationConfirmationLine("Bilaspur", true, false), /住在Bilaspur/);
  });

  it("returns same_city when interview title names Bilaspur even if question does not", () => {
    const guidance = relocationGuidanceForQuestion(
      { text: "Are you willing to relocate?" },
      ["Hi, I am from Bilaspur, Chhattisgarh."],
      { title: "Social Media Executive - Bilaspur" },
    );
    assert.equal(guidance?.kind, "same_city");
  });

  it("returns different_city when relocating to a different city and unknown_city when unspecified", () => {
    const diff = relocationGuidanceForQuestion(
      { text: "Are you willing to relocate to Mumbai?" },
      [AYAN_INTRO],
    );
    assert.equal(diff?.kind, "different_city");
    if (diff?.kind === "different_city") assert.equal(diff.targetCity, "Mumbai");

    const unk = relocationGuidanceForQuestion(
      { text: "Are you willing to relocate?" },
      [AYAN_INTRO],
    );
    assert.equal(unk?.kind, "unknown_city");
  });

  it("does not trigger a false re-ask alert on intro when confirming Bilaspur relocation", () => {
    const ledger = recordAnswer(
      emptyLedger(),
      0,
      "Please introduce yourself and briefly tell us about your most relevant work experience.",
      "I live in Bilaspur.",
    );
    const spoken =
      "I see you mentioned earlier that you live in Bilaspur, so relocation won't be an issue since you're already here — is that correct?";
    assert.equal(looksLikeReask(spoken, ledger, 3), false);
  });

  it("extracts district/city cleanly from multi-part Indian addresses and adapts typo relocation questions", () => {
    const loc1 = extractCandidateLocation("I am from Ajat Nagar, Godripara, District Bilaspur.");
    assert.ok(loc1);
    assert.match(loc1.full, /Bilaspur/);
    const guidance1 = relocationGuidanceForQuestion(
      { text: "are you willing to relocate to Bilaspur chhatisgarh" },
      ["I am from Ajat Nagar, Godripara, District Bilaspur. I am not from in Lathpur, Chhattisgarh."],
    );
    assert.ok(guidance1);
    assert.equal(guidance1.kind, "same_city");
    assert.equal(guidance1.candidateCity, "Bilaspur");

    const loc2 = extractCandidateLocation("I am from Bilaspur District.");
    assert.ok(loc2);
    assert.equal(loc2.city, "Bilaspur");
    const guidance2 = relocationGuidanceForQuestion(
      { text: "are you willing to relocate to Bilaspur chhatisgarh" },
      ["Yeah. No, no, ma'am. I am from Ajat Nagar, Godripara, District Bilaspur. I have, I am not from in Lathpur, Chhattisgarh. I am from Bilaspur District."],
    );
    assert.ok(guidance2);
    assert.equal(guidance2.kind, "same_city");
    assert.equal(guidance2.candidateCity, "Bilaspur");
  });

  it("ignores negated location statements", () => {
    assert.equal(extractCandidateLocation("I am not from Lathpur, Chhattisgarh."), null);
  });

  it("formats candidate facts prompt block cleanly", () => {
    const facts = extractCandidateFacts([AYAN_INTRO, "My current CTC is 5,64,000 per annum."]);
    const block = candidateFactsPromptBlock(facts);
    assert.match(block, /Bilaspur, Chhattisgarh/);
    assert.match(block, /5,64,000/);
  });
});

describe("chat prompt and report directly populate early answers and adapt relocation", () => {
  it("buildInterviewerPrompt includes shared facts, skips answered location, and adapts relocation", () => {
    const msgs = buildInterviewerPrompt({
      interview: {
        id: "int-1",
        title: "HR & Social Media Executive",
        objective: "Screen candidate",
        aiName: "Sarah",
        aiTone: "PROFESSIONAL",
        language: "en",
        followUpDepth: "MODERATE",
        chatEnabled: true,
        voiceEnabled: false,
        videoEnabled: false,
        questions: [
          { id: "q1", text: "Please introduce yourself.", type: "OPEN_ENDED", order: 0 },
          { id: "q2", text: "Where do you currently live?", type: "OPEN_ENDED", order: 1 },
          { id: "q3", text: "We want you to relocate to Bilaspur", type: "OPEN_ENDED", order: 2 },
        ],
      } as never,
      conversationHistory: [
        { role: "assistant", content: "Please introduce yourself." },
        { role: "user", content: AYAN_INTRO },
      ],
      currentQuestionIndex: 0,
    });
    const sys = String(msgs[0].content);
    assert.match(sys, /CANDIDATE FACTS ALREADY SHARED/);
    assert.match(sys, /Where do you currently live\? \| ALREADY ANSWERED EARLIER/);
    assert.match(sys, /We want you to relocate to Bilaspur \| CANDIDATE ALREADY LIVES IN BILASPUR/);
  });

  it("populates answerExcerpt and report rows for skipped early-answered questions and confirmed relocation", () => {
    const planned = [
      { text: "Please introduce yourself.", order: 0, validationRules: { excludeFromScore: true } },
      { text: "Where do you currently live?", order: 1, validationRules: { excludeFromScore: true } },
      { text: "We want you to relocate to Bilaspur", order: 2, validationRules: { excludeFromScore: true } },
    ];
    const messages = [
      { id: "1", role: "ASSISTANT", contentType: "TEXT", content: "Please introduce yourself.", timestamp: "2026-12-01T10:56:13Z" },
      { id: "2", role: "USER", contentType: "TEXT", content: AYAN_INTRO, timestamp: "2026-12-01T10:56:51Z" },
      {
        id: "3",
        role: "ASSISTANT",
        contentType: "TEXT",
        content: "I see you mentioned earlier that you live in Bilaspur, so relocation won't be an issue since you're already here — is that correct?",
        timestamp: "2026-12-01T10:59:42Z",
      },
      { id: "4", role: "USER", contentType: "TEXT", content: "Yes, correct.", timestamp: "2026-12-01T10:59:54Z" },
    ];

    assert.equal(findQuestionMessageIndex("We want you to relocate to Bilaspur", messages), 2);
    assert.match(findAnswerExcerpt("Where do you currently live?", messages) ?? "", /Bilaspur, Chhattisgarh/);
    assert.equal(findAnswerExcerpt("We want you to relocate to Bilaspur", messages), "Yes, correct.");

    const merged = mergeQuestionEvaluations({
      planned,
      evaluations: [{ question: "Please introduce yourself.", score: null, evaluation: "Strong background." }],
      excludedTexts: [],
      messages,
    });
    assert.equal(merged.length, 3);
    assert.match(merged[1].evaluation, /Answered earlier in conversation: .*Bilaspur, Chhattisgarh/);

    const report = buildReportData({
      insights: { questionEvaluations: merged, criteriaEvaluations: [] },
      interviewQuestions: planned,
      excludedQuestionTexts: planned.map((q) => q.text),
      messages,
    });
    assert.match(report.questions[1].answerExcerpt ?? "", /Bilaspur, Chhattisgarh/);
    assert.equal(report.questions[2].answerExcerpt, "Yes, correct.");

    const summaryPrompt = buildSummaryPrompt("HR Executive", messages, null, null, planned);
    assert.match(String(summaryPrompt[0].content), /\[ANSWERED EARLIER BY CANDIDATE: ".*Bilaspur, Chhattisgarh.*"\]/);
  });
});

describe("voice relays wire location facts and relocation adaptation", () => {
  const gem = readFileSync("server/gemini-voice-relay.ts", "utf8");
  const oai = readFileSync("server/openai-voice-relay.ts", "utf8");
  const volc = readFileSync("server/voice-relay.ts", "utf8");
  const chat = readFileSync("src/app/api/ai/chat/route.ts", "utf8");

  it("all voice relays use relocationGuidanceForQuestion and candidateFactsPromptBlock", () => {
    for (const src of [gem, oai, volc]) {
      assert.match(src, /relocationGuidanceForQuestion/);
      assert.match(src, /candidateFactsPromptBlock/);
    }
    assert.match(chat, /text\?: string \| null/);
  });

  it("prevents back-to-back duplicate spoken questions or acknowledgements on relays", () => {
    assert.match(gem, /consumedVoicedAudioAt/);
    assert.match(gem, /lastVoicedAudioAt > consumedVoicedAudioAt/);
    assert.match(gem, /if \(clientTurnOpen \|\| Date\.now\(\) >= playbackEndsAt\)/);
    assert.match(gem, /!isCompleteSpokenQuestion\(rawCut\)/);
    assert.match(gem, /buildPostMoveInstruction\(/);

    assert.match(oai, /buildPostMoveInstruction\(/);
    assert.doesNotMatch(oai, /requestAssistantResponse\("reask correction"\)/);
  });
});

describe("post-move speech dedupe prevents duplicate audio turns", () => {
  it("suppresses a follow-up turn when the current turn already asked a question aloud", () => {
    const out = buildPostMoveInstruction({
      alreadySpoken: "Got it, 5 lakhs 64 thousand per annum. And what are you expecting for your next role?",
      questionNumber: 3,
      totalQuestions: 11,
      questionText: "What is your expected CTC?",
    });
    assert.equal(out.askedAlready, true);
    assert.equal(out.needsFollowUp, false);
    assert.match(out.instruction, /ALREADY spoke and asked a question/i);
    assert.match(out.instruction, /do NOT speak again/i);
  });

  it("forbids repeating an acknowledgement when only acknowledgement was spoken before signal_question_change", () => {
    const out = buildPostMoveInstruction({
      alreadySpoken: "I understand you're in Bilaspur.",
      questionNumber: 4,
      totalQuestions: 11,
      questionText: "We want you to relocate to Bilaspur",
      relocInstruction: "Moved to question 4 of 11. Say: I see you live in Bilaspur, is that correct?",
    });
    assert.equal(out.askedAlready, false);
    assert.equal(out.needsFollowUp, true);
    assert.match(out.instruction, /ALREADY acknowledged the participant out loud/i);
    assert.match(out.instruction, /do NOT repeat/i);
    assert.match(out.instruction, /I see you live in Bilaspur/);
  });

  it("uses normal transition prompt when nothing was spoken before the tool call", () => {
    const out = buildPostMoveInstruction({
      alreadySpoken: "",
      questionNumber: 2,
      totalQuestions: 5,
      questionText: "What is your current CTC?",
    });
    assert.equal(out.askedAlready, false);
    assert.equal(out.needsFollowUp, true);
    assert.doesNotMatch(out.instruction, /ALREADY acknowledged/i);
    assert.match(out.instruction, /Moved to question 2 of 5/);
  });

  it("distinguishes finished questions from cut-off fragments on barge-in", () => {
    assert.equal(spokenTurnAskedQuestion("I understand you're in Bilaspur."), false);
    assert.equal(spokenTurnAskedQuestion("What are your salary expectations for your next role?"), true);
    assert.equal(isCompleteSpokenQuestion("Thanks, I appreciate that. Could you elaborate?"), true);
    assert.equal(isCompleteSpokenQuestion("Thanks, I"), false);
  });
});
