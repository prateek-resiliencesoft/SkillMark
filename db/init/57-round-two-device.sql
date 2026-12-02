-- ────────────────────────────────────────────────────────────
-- 57-round-two-device.sql: candidate device metadata captured
-- on Round 2 join so recruiters/support can diagnose device or
-- browser-specific issues.
--
-- Idempotent: safe to re-run on an existing database:
--   docker compose exec -T db psql -U skillmark -d skillmark < db/init/57-round-two-device.sql
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.round_two_interviews
  ADD COLUMN IF NOT EXISTS "candidateDevice" jsonb;

NOTIFY pgrst, 'reload schema';
