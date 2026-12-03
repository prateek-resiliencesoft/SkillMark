-- ────────────────────────────────────────────────────────────
-- 58-left-followup-pending.sql: delayed "you left your interview" WhatsApp follow-up.
--
-- The automatic follow-up no longer goes out the moment a session is marked ABANDONED.
-- Abandon only records a pending follow-up on the candidate; the report sweeper sends it
-- once it is due (LEFT_FOLLOWUP_DELAY_MINUTES, default 30) and only if the candidate still
-- has not come back or completed. Completing any session of the candidate clears it.
--
--   followupDueAt        when the follow-up becomes due (NULL = nothing pending)
--   followupDueSessionId the abandoned session that scheduled it
--   followupDueToken     the invite token at scheduling time (a rotated link cancels it)
--
-- "Sent" is still tracked by 37-followup-sent.sql (followupSentAt / followupSentToken).
-- Idempotent: safe to re-run.
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.candidates
  ADD COLUMN IF NOT EXISTS "followupDueAt"        timestamptz,
  ADD COLUMN IF NOT EXISTS "followupDueSessionId" uuid,
  ADD COLUMN IF NOT EXISTS "followupDueToken"     text;

CREATE INDEX IF NOT EXISTS idx_candidates_followup_due
  ON public.candidates ("followupDueAt")
  WHERE "followupDueAt" IS NOT NULL;

NOTIFY pgrst, 'reload schema';
