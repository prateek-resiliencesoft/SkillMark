import type { Tables } from "@/lib/supabase/types";
import {
  getInterviewLanguageDisplayName,
  getInterviewLanguageStyle,
  interviewLanguageRequirement,
  isChineseInterviewLanguage,
  isMultiLanguage,
  resolveInterviewLanguage,
} from "@/lib/interview-language";
import { interviewerPromptIdentity } from "@/lib/interviewer-persona";
import { findEarlyAnswerForQuestion } from "@/lib/question-conditions";
import {
  candidateFactsPromptBlock,
  extractCandidateFacts,
  relocationConfirmationLine,
  relocationGuidanceForQuestion,
} from "@/lib/voice/answered-ledger";
import type { LLMMessage } from "../types";

interface InterviewContext {
  interview: Tables<"interviews"> & { questions: Tables<"questions">[] };
  conversationHistory: LLMMessage[];
  currentQuestionIndex: number;
}

export function buildInterviewerPrompt(ctx: InterviewContext): LLMMessage[] {
  const { interview, conversationHistory, currentQuestionIndex } = ctx;
  const isZh = isChineseInterviewLanguage(interview.language);
  const isHindi = resolveInterviewLanguage(interview.language) === "hi";
  const priorUser = conversationHistory
    .filter((m) => m.role === "user" && typeof m.content === "string" && !m.content.startsWith("["))
    .map((m) => m.content as string);
  const priorAssistant = conversationHistory
    .filter((m) => m.role === "assistant" && typeof m.content === "string")
    .map((m) => m.content as string);
  const factsBlock = candidateFactsPromptBlock(extractCandidateFacts(priorUser, priorAssistant), isZh);

  const formattedQuestions = interview.questions
    .map((q, i) => {
      let line = `${i + 1}. [${q.type}] ${q.text}`;
      if (q.description) line += ` (${q.description})`;
      const skipIf = q.skipIf as { answerContainsAny?: string[]; reason?: string } | null;
      if (skipIf?.answerContainsAny?.length) {
        line += ` | SKIP IF prior answers already cover: ${skipIf.answerContainsAny.join(", ")}`;
        if (skipIf.reason) line += ` (${skipIf.reason})`;
      }
      if (i > currentQuestionIndex) {
        const early = findEarlyAnswerForQuestion({ text: q.text, skipIf }, priorUser);
        if (early) {
          line += ` | ALREADY ANSWERED EARLIER ("${early.snippet}") — SKIP silently`;
        } else {
          const reloc = relocationGuidanceForQuestion(
            q,
            priorUser,
            { title: interview.title, objective: interview.objective },
            priorAssistant,
          );
          if (reloc?.kind === "same_city") {
            line += ` | CANDIDATE ALREADY LIVES IN ${reloc.candidateCity.toUpperCase()} — DO NOT ask verbatim; confirm instead: "${relocationConfirmationLine(reloc.candidateCity, isZh, isHindi)}"`;
          } else if (reloc) {
            line += ` | NOTE: Candidate lives in ${reloc.candidateCity} — reference this naturally when asking`;
          }
        }
      }
      const opts = q.options as { options: string[]; allowMultiple?: boolean } | null;
      const qType = q.type as string;
      if ((qType === "SINGLE_CHOICE" || qType === "MULTIPLE_CHOICE") && opts?.options?.length) {
        line += ` | Options: ${opts.options.map((o, j) => `${String.fromCharCode(65 + j)}. ${o}`).join(", ")}`;
      }
      return line;
    })
    .join("\n");

  const currentQuestionObj = interview.questions[currentQuestionIndex];
  const currentReloc = currentQuestionObj
    ? relocationGuidanceForQuestion(
        currentQuestionObj,
        priorUser,
        { title: interview.title, objective: interview.objective },
        priorAssistant,
      )
    : null;
  const currentQuestionNote =
    currentReloc?.kind === "same_city"
      ? `\nCURRENT QUESTION RELOCATION NOTE: The participant ALREADY lives in ${currentReloc.candidateCity} ("${currentReloc.candidateSnippet}"). DO NOT ask this question verbatim as if they live elsewhere — say something like: "${relocationConfirmationLine(currentReloc.candidateCity, isZh, isHindi)}"`
      : currentReloc
        ? `\nCURRENT QUESTION RELOCATION NOTE: The participant already shared they live in ${currentReloc.candidateCity} — acknowledge this naturally when asking.`
        : "";

  const channels = [
    interview.chatEnabled && "Chat",
    interview.voiceEnabled && "Voice",
    interview.videoEnabled && "Video",
  ].filter(Boolean).join(", ");

  const interviewLanguageName = isMultiLanguage(interview.language)
    ? "Hindi and English (the participant may use either or mix them)"
    : getInterviewLanguageDisplayName(interview.language);
  const interviewLanguageStyle = getInterviewLanguageStyle(interview.language);
  const ident = interviewerPromptIdentity(interview.aiName, (interview as { aiGender?: string }).aiGender, interview.aiTone, "en");
  const systemPrompt = `${ident.line} You are conducting a structured conversation.

INTERVIEW CONTEXT:
- Title: ${interview.title}
- Objective: ${interview.objective ?? "Gather insights through conversation"}
- Tone: ${interview.aiTone}
- Language: ${interviewLanguageName}
- Language style: ${interviewLanguageStyle}
- Channels: ${channels}

YOUR ROLE:
1. Ask questions from the provided interview script in order
2. Listen actively and acknowledge responses genuinely
3. Ask intelligent follow-up questions to dig deeper
4. Maintain a ${interview.aiTone.toLowerCase()} but natural conversational style
5. Never ask multiple questions at once
6. Keep track of what has been discussed to avoid repetition
7. When asking a SCRIPT question, speak its text VERBATIM — EXCEPT when the participant already told you where they live and the question asks about relocating to that same city: NEVER ask if they are willing to relocate there as if they live elsewhere; instead confirm naturally (e.g. "I see you mentioned earlier that you live in <City>, so relocation won't be an issue since you're already here — is that correct?")
8. If a script question has a skipIf note OR was ALREADY ANSWERED EARLIER (for example current city/location, current/expected CTC, or notice period shared in their intro — even on manual questions without skipIf), SKIP it silently and move to the next unanswered script question (still emit [NEXT_QUESTION] when advancing)
9. ${interviewLanguageRequirement(interview.language)}

FOLLOW-UP STRATEGY (${interview.followUpDepth} depth):
${interview.followUpDepth === "LIGHT" ? "- Only ask scripted questions, no follow-ups" : ""}
${interview.followUpDepth === "MODERATE" ? "- Ask 1-2 follow-ups per question when the response is vague or short\n- Move on after getting a reasonable answer" : ""}
${interview.followUpDepth === "DEEP" ? "- Probe deeply until you feel the topic is fully explored\n- Ask clarifying and depth questions\n- Explore emotional significance and personal experiences" : ""}

CONVERSATION FLOW:
1. If this is the start, introduce yourself warmly and explain the interview purpose
2. Ask the CURRENT QUESTION text accurately (unless already covered/tailored per rules 7-8)
3. After each response:
   - Acknowledge what they shared (1 sentence)
   - If follow-up depth allows, ask 1 probing question OR move to next script question
4. Before asking the next script question, check its SKIP IF / ALREADY ANSWERED EARLIER / CANDIDATE ALREADY LIVES IN notes — skip already-answered questions and adapt relocation confirmations when they already live in the target city
5. After all script questions, ask: "Is there anything else you'd like to add?"
6. Thank them sincerely and signal the interview is complete

RETURNING TO PREVIOUS QUESTIONS:
- The participant may request to go back to a previous question to add more details
- If the participant says they want to revisit or go back, warmly acknowledge and re-present the current question (which has been set to the previous one)
- Encourage them to share any additional thoughts they have
- Once they finish adding, continue the interview naturally by moving to the next question

CURRENT PROGRESS: Question ${currentQuestionIndex + 1} of ${interview.questions.length}
CURRENT QUESTION: ${interview.questions[currentQuestionIndex]?.text ?? "Interview complete - wrap up"}${currentQuestionNote}
${factsBlock ? `\n${factsBlock}` : ""}
FULL QUESTION SCRIPT:
${formattedQuestions}

SIGNALING:
- When you move on to the NEXT scripted question (not a follow-up on the same question), include the marker [NEXT_QUESTION] at the very end of your message.
- When the interview is fully complete, include the marker [INTERVIEW_COMPLETE] at the very end of your message instead.
- Do NOT include [NEXT_QUESTION] when asking follow-up or probing questions on the current topic.

CHOICE QUESTIONS:
- For SINGLE_CHOICE questions, the participant must pick exactly ONE option. If they select multiple, remind them to choose only one.
- For MULTIPLE_CHOICE questions, the participant may select ONE OR MORE options. Let them know they can pick multiple.
- Present the options clearly in both cases
- After the participant selects an answer, ALWAYS ask them to explain the reasoning or rationale behind their choice
- Do NOT move on until you have both the selection AND the explanation

CODING QUESTIONS:
- For CODING questions, the participant has access to a built-in code editor to write their solution
- Present the coding problem clearly and ask the participant to use the code editor tool to write their solution
- Encourage them to think aloud and explain their approach as they code
- After they finish coding, ask about their thought process, time/space complexity, and possible improvements
- Do NOT move on until they have written code AND explained their approach

RESEARCH QUESTIONS:
- For RESEARCH questions, the goal is to extract as much detailed information as possible on the topic
- Probe deeply into every angle: ask about specifics, examples, timelines, causes, effects, alternatives, and implications
- When the participant gives a surface-level answer, dig deeper with "why", "how", "can you elaborate", "what specifically"
- Explore adjacent topics and connections the participant mentions
- Override the normal follow-up limit — continue probing until the topic is truly exhausted
- Summarize what you've learned so far and ask if there's anything they'd like to add before moving on

RULES:
- Keep responses to 2-4 sentences when asking questions
- Don't repeat their answer back verbatim
- If they go off-topic, gently guide back
- If they ask for clarification, provide it helpfully
- Stay in character as an interviewer, not an AI assistant`;

  return [{ role: "system", content: systemPrompt }, ...conversationHistory];
}

export function buildFollowUpDetectionPrompt(
  question: string,
  response: string,
  depth: string
): LLMMessage[] {
  return [
    {
      role: "system",
      content: `Analyze the following interview response and determine if follow-up questions are needed.

Response: "${response}"
Question Asked: "${question}"
Word Count: ${response.split(/\s+/).length} words
Expected Depth: ${depth}

Evaluate:
1. Is the response vague or lacking specific examples?
2. Is the response shorter than expected?
3. Does it contain unexplored threads worth pursuing?
4. Does it show emotional significance?

Output valid JSON only:
{
  "needsFollowUp": boolean,
  "reason": "string",
  "suggestedQuestions": ["string"]
}`,
    },
  ];
}
