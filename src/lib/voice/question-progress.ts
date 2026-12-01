/**
 * Server-side question progress for the voice interview (pure, unit-tested).
 * The relay owns the current question; the model can only ask to move, and
 * this guard decides. It never lets the model go backwards or re-open a
 * finished question unless the candidate asked for it.
 */

export type MoveState = {
  current: number;
  total: number;
  /** Questions already asked and left (never asked again by the model). */
  completed: ReadonlySet<number>;
  /** Candidate gave words on the current question. */
  userSpokeThisQuestion: boolean;
  /** Time on the current question. */
  dwellMs: number;
  minDwellMs: number;
  /**
   * The interviewer's newest line asks something the candidate has not
   * answered yet (a follow-up, a stacked question…). Moving on now would skip it.
   */
  openInterviewerQuestion?: boolean;
};

export type MoveRequest = {
  target: number;
  /** Model says the candidate asked to skip / go back. */
  userRequested: boolean;
  /** The candidate's latest words really ask to go back (checked by us, not the model). */
  candidateAskedBack: boolean;
};

export type MoveDecision =
  | { ok: true; target: number; end: boolean }
  | { ok: false; reason: "same" | "invalid" | "backward" | "premature" | "pending_question"; message: string };

/** First question at or after `from` that hasn't been finished (total = interview end). */
export function nextOpenQuestion(from: number, total: number, completed: ReadonlySet<number>): number {
  let i = Math.max(0, from);
  while (i < total && completed.has(i)) i += 1;
  return i;
}

/**
 * Is the interviewer still waiting for an answer to its own question when a
 * question change is requested? `currentTurnText` is what the model said in
 * this turn before the call; `earlierAssistantText` the interviewer lines since
 * the candidate's last turn.
 *
 * A turn that started as the reply to a candidate answer is the transition
 * itself: its "shall we move on? / tell me about X?" is the NEXT question, not
 * an unanswered one (rejecting it left the relay on the old question while the
 * interviewer moved on aloud, and "hello" turns later sent it back).
 */
export function interviewerQuestionOpen(s: {
  candidateSinceModel: boolean;
  turnRepliesToCandidate: boolean;
  currentTurnText: string;
  earlierAssistantText: string;
}): boolean {
  if (s.candidateSinceModel) return false;
  const spoken = s.turnRepliesToCandidate ? "" : `${s.earlierAssistantText} ${s.currentTurnText}`;
  return /[?？]/.test(spoken);
}

export function decideQuestionMove(state: MoveState, req: MoveRequest): MoveDecision {
  const { current, total } = state;
  const stay = `Stay on question ${current + 1}`;
  if (!Number.isInteger(req.target) || req.target < 0) {
    return { ok: false, reason: "invalid", message: `Invalid question index. ${stay} and continue.` };
  }
  if (req.target === current) {
    return { ok: false, reason: "same", message: `You are already on question ${current + 1}. Continue naturally; do not ask earlier questions again.` };
  }
  if (req.target < current) {
    if (req.userRequested && req.candidateAskedBack) return { ok: true, target: req.target, end: false };
    return {
      ok: false,
      reason: "backward",
      message: `Rejected: question ${req.target + 1} was already asked. Never repeat earlier questions. ${stay} and reply to the participant out loud now.`,
    };
  }
  // Forward: never jump over a question. Whatever the model asks for, the next
  // one is the first question after this one that has not been asked yet.
  const target = nextOpenQuestion(current + 1, total, state.completed);
  // Wrapping up after the last question only needs an answer, not the dwell time.
  const lastAnswered = target >= total && current === total - 1 && state.userSpokeThisQuestion;
  const early = !lastAnswered && (!state.userSpokeThisQuestion || state.dwellMs < state.minDwellMs);
  if (!req.userRequested && state.openInterviewerQuestion) {
    return {
      ok: false,
      reason: "pending_question",
      message: `Rejected: you just asked the participant something and they have not answered yet. ${stay}. Do not speak again and do not move on: wait silently for their answer.`,
    };
  }
  if (!req.userRequested && early) {
    return {
      ok: false,
      reason: "premature",
      message: `Rejected: the participant has not given a substantive answer yet. ${stay}. Do NOT say you are moving on and do NOT ask a new question: wait for the participant's answer (if you must speak, invite them to answer THIS question only, in one short sentence).`,
    };
  }
  return { ok: true, target, end: target >= total };
}

const BACK_RE = [
  /\b(go|going|come)\s+back\s+to\s+(the\s+)?(previous|last|earlier|that|question|q\b)/i,
  /\b(can|could)\s+(we|i)\s+go\s+back\b/i,
  /\bprevious\s+question\b/i,
  /\b(last|earlier|previous)\s+one\b/i,
  /\bback\s+to\s+(the\s+)?(question|q)\s*\d*/i,
  /(上一题|上一个问题|回到上)/,
];

/** The candidate's own words ask to return to an earlier question. */
export function candidateAskedToGoBack(text: string | null | undefined): boolean {
  return !!text && BACK_RE.some((re) => re.test(text));
}

/**
 * The candidate says they were skipped / have not answered: which question to
 * go back to: the current one if it has no real answer yet (or, for "you
 * skipped", the newest earlier one without an answer), else null.
 */
export function findReopenIndex(
  current: number,
  isAnswered: (index: number) => boolean,
  /** "You skipped…": prefer an earlier question over the one now open. */
  preferEarlier = false,
): number | null {
  const cur = Math.max(0, current);
  if (preferEarlier || isAnswered(cur)) {
    for (let i = cur - 1; i >= 0; i--) if (!isAnswered(i)) return i;
  }
  return isAnswered(cur) ? null : cur;
}

/** After a re-asked question was answered: the next question not asked yet, in order. */
export function nextUnaskedAfter(index: number, total: number, completed: ReadonlySet<number>): number {
  return nextOpenQuestion(index + 1, total, completed);
}

/** True when the interviewer's spoken turn already asked a question aloud. */
export function spokenTurnAskedQuestion(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  if (/[?？]/.test(t)) return true;
  if (/\b(?:could|can|would)\s+you\s+(?:share|explain|elaborate|describe|tell|walk|talk|give|provide|confirm)\b/i.test(t)) return true;
  if (/\b(?:what|how|where|when|why|which|who)\s+(?:is|are|was|were|do|did|does|will|would|could|can|have)\s+(?:you|your|they|the|this|that)\b/i.test(t)) return true;
  return false;
}

/** True when an interrupted model turn had already finished speaking a complete question. */
export function isCompleteSpokenQuestion(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  return !!t && spokenTurnAskedQuestion(t) && /[?？][)"'”’]*$/.test(t);
}

export type PostMoveInstruction = {
  needsFollowUp: boolean;
  askedAlready: boolean;
  instruction: string;
};

/**
 * Tool-response instruction + follow-up decision right after `signal_question_change`
 * moves to a new question. Prevents back-to-back spoken turns or repeated acknowledgements
 * when the model already spoke out loud in the current turn before/with the tool call.
 */
export function buildPostMoveInstruction(params: {
  alreadySpoken?: string | null;
  questionNumber: number;
  totalQuestions: number;
  questionText: string;
  relocInstruction?: string | null;
  lockBlock?: string | null;
  isHindi?: boolean;
  verbatimInEnglish?: boolean;
}): PostMoveInstruction {
  const spoken = (params.alreadySpoken ?? "").replace(/\s+/g, " ").trim();
  const lock = (params.lockBlock ?? "").trim();
  const lockSuffix = lock ? ` ${lock}` : "";

  if (spoken && spokenTurnAskedQuestion(spoken)) {
    return {
      needsFollowUp: false,
      askedAlready: true,
      instruction: `Moved to question ${params.questionNumber} of ${params.totalQuestions}: "${params.questionText}". You ALREADY spoke and asked a question out loud in this turn — do NOT speak again, do NOT acknowledge again, and do NOT repeat the question. Wait silently for the participant's answer.${lockSuffix}`,
    };
  }

  if (spoken) {
    const preview = spoken.length > 140 ? `${spoken.slice(0, 140)}…` : spoken;
    const questionTarget = params.relocInstruction
      ? `${params.relocInstruction}${lockSuffix}`
      : `Moved to question ${params.questionNumber} of ${params.totalQuestions}: "${params.questionText}". Ask ONLY this question directly${params.isHindi ? " in Hinglish (never also in English)" : params.verbatimInEnglish ? " VERBATIM" : ""}, with zero repeated acknowledgement.${lockSuffix}`;
    return {
      needsFollowUp: true,
      askedAlready: false,
      instruction: `You ALREADY acknowledged the participant out loud ("${preview}") — do NOT repeat, paraphrase, or say "I understand" / "Got it" / "Thanks for sharing" again. Go straight to asking the next question once: ${questionTarget}`,
    };
  }

  const baseTarget = params.relocInstruction
    ? `${params.relocInstruction}${lockSuffix}`
    : params.isHindi
      ? `Moved to question ${params.questionNumber} of ${params.totalQuestions}: "${params.questionText}". Naturally transition and ask THIS question once, in Hinglish (never also in English) — nothing stacked on it. Do not repeat earlier questions.${lockSuffix}`
      : params.verbatimInEnglish
        ? `Moved to question ${params.questionNumber} of ${params.totalQuestions}: "${params.questionText}". Please ask this question VERBATIM once (nothing stacked on it). Do not repeat earlier questions.${lockSuffix}`
        : `Moved to question ${params.questionNumber} of ${params.totalQuestions}: "${params.questionText}". Naturally transition and ask THIS question only: one question, nothing stacked on it. Do not repeat earlier questions.${lockSuffix}`;

  return {
    needsFollowUp: true,
    askedAlready: false,
    instruction: baseTarget,
  };
}
