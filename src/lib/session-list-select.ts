/**
 * Session columns for list/dashboard embeds.
 * Omits fat blobs (screenshots, recordings, anti-cheat logs, full summary text)
 * that list UIs never render — detail views fetch those separately.
 *
 * Rows built from these go through compactListSession / compactListCandidate (src/lib/list-row-compact.ts).
 */
/**
 * Score-only slices of `insights` (no reasoning text, key insights, tone, findings).
 * Server code folds them back into a compact `insights` object via compactListSession().
 */
const LIST_INSIGHT_PATHS =
  "listQuestionEvals:insights->questionEvaluations, listCriteriaEvals:insights->criteriaEvaluations, listCodeEvals:insights->codeEvaluations, listCaptureFailure:insights->captureFailure";

const SESSION_LIST_CORE =
  "id, interviewId, candidateId, participantName, participantEmail, participantPhone, status, modeUsed, startedAt, completedAt, lastActivityAt, lastHeartbeatAt, interviewBeganAt, totalDurationSeconds, endReason, reportStatus, reportAttempts, reportStartedAt, dataArchivedAt, supersededAt, mediaReviewStatus, mediaClearedAt, mediaExpiresAt, createdAt, updatedAt";

/** List rows: no full insights/themes, no transcript ids — counts only. */
export const SESSION_LIST_COLUMNS = `${SESSION_LIST_CORE}, ${LIST_INSIGHT_PATHS}`;

/**
 * Candidate columns for list tables. Leaves out the fat ones (profile with the full
 * CV text, tailored questions, invite message history, revoked tokens) — the detail
 * sheet loads those with candidate.getById. A few profile fields come as JSON paths.
 */
export const CANDIDATE_LIST_COLUMNS =
  "id, interviewId, name, email, phone, gender, birthday, notes, education, school, major, graduationYear, workExperience, inviteToken, sessionId, createdAt, updatedAt, batchId, emailStatus, emailSentAt, whatsappStatus, whatsappSentAt, lastSendError, scheduledAt, expiresAt, emailProvider, whatsappProvider, skills, tailorInterview, followupSentAt, followupSentToken, followupError, decisionStatus, watchlistedAt, watchlistDismissedAt, profileCvPath:profile->>cvPath, profileFileName:profile->>fileName";

/** Extra profile fields the batch detail table shows. */
export const CANDIDATE_BATCH_PROFILE_PATHS =
  "profileHeadline:profile->>headline, profileTechStack:profile->techStack, profileYears:profile->totalExperienceYears, profileReviewFlags:profile->reviewFlags, profileProjects:profile->projects";

/** Candidate list embed (interview-scoped). */
export const CANDIDATE_LIST_WITH_SESSION = `${CANDIDATE_LIST_COLUMNS}, session:sessions!candidates_sessionId_fkey(${SESSION_LIST_COLUMNS})`;

/** Cross-project candidate list. */
export const CANDIDATE_LIST_ALL_WITH_SESSION = `${CANDIDATE_LIST_WITH_SESSION}, interview:interviews!inner(id, title, objective, jobRole)`;

/** Walk-in sessions for interview list. */
export const WALKIN_SESSION_LIST = `${SESSION_LIST_COLUMNS}, messages(count)`;

/** Walk-ins on the all-candidates page. */
export const WALKIN_SESSION_LIST_ALL = `${WALKIN_SESSION_LIST}, interview:interviews!inner(id, title, objective, jobRole)`;

/** session.listByInterview */
export const SESSION_LIST_WITH_MESSAGE_COUNT = `${SESSION_LIST_COLUMNS}, messages(count)`;

/** Even slimmer: admin activity tables that only need status/timing. */
export const SESSION_ACTIVITY_COLUMNS =
  "id, interviewId, candidateId, participantName, participantEmail, status, endReason, reportStatus, summary, insights, lastHeartbeatAt, totalDurationSeconds, createdAt, completedAt" as const;
