-- ────────────────────────────────────────────────────────────
-- 59-candidate-rounds.sql: unlimited "next rounds" per candidate (Manual live panel or AI).
-- Round 1 stays virtual (the candidate + session; decision = candidates."decisionStatus").
-- candidate_rounds only holds rounds >= 2 and points at the real record:
--   manual -> round_two_interviews ("roundTwoId" = latest attempt)
--   ai     -> a hidden interviews row ("aiInterviewId") + its own candidates row ("aiCandidateId")
-- Status is derived from the underlying record, so it is not stored here.
--
-- Idempotent:
--   docker compose exec -T db psql -U skillmark -d skillmark < db/init/59-candidate-rounds.sql
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.candidate_rounds (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  "projectId"      uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  "candidateId"    uuid NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  "roundNumber"    integer NOT NULL CHECK ("roundNumber" >= 2),
  kind             text NOT NULL CHECK (kind IN ('ai', 'manual')),
  decision         text NULL CHECK (decision IS NULL OR decision IN ('approved', 'rejected', 'hold')),
  "decidedBy"      uuid NULL,
  "decidedAt"      timestamptz NULL,
  "aiMode"         text NULL CHECK ("aiMode" IS NULL OR "aiMode" IN ('fixed', 'dynamic')),
  objective        text NULL,
  "questionPlan"   jsonb NOT NULL DEFAULT '[]'::jsonb,
  "roundTwoId"     uuid NULL REFERENCES public.round_two_interviews(id) ON DELETE SET NULL,
  "aiInterviewId"  uuid NULL REFERENCES public.interviews(id) ON DELETE SET NULL,
  "aiCandidateId"  uuid NULL REFERENCES public.candidates(id) ON DELETE SET NULL,
  "expiresAt"      timestamptz NULL,
  "cancelledAt"    timestamptz NULL,
  "aiSummary"      jsonb NULL,
  "createdBy"      uuid NULL,
  "createdAt"      timestamptz NOT NULL DEFAULT now(),
  "updatedAt"      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.candidate_rounds DROP CONSTRAINT IF EXISTS candidate_rounds_kind_fields_check;
ALTER TABLE public.candidate_rounds
  ADD CONSTRAINT candidate_rounds_kind_fields_check CHECK (
    (kind = 'manual' AND "aiMode" IS NULL AND "aiInterviewId" IS NULL AND "aiCandidateId" IS NULL)
    OR (kind = 'ai' AND "roundTwoId" IS NULL)
  );

-- Why a round was rejected (shown to the team; optionally sent to the candidate) and when they were told.
ALTER TABLE public.candidate_rounds ADD COLUMN IF NOT EXISTS "decisionReason" text NULL;
ALTER TABLE public.candidate_rounds ADD COLUMN IF NOT EXISTS "decisionNotifiedAt" timestamptz NULL;

CREATE UNIQUE INDEX IF NOT EXISTS candidate_rounds_candidate_number_uidx
  ON public.candidate_rounds ("candidateId", "roundNumber");
CREATE UNIQUE INDEX IF NOT EXISTS candidate_rounds_round_two_uidx
  ON public.candidate_rounds ("roundTwoId") WHERE "roundTwoId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS candidate_rounds_project_idx
  ON public.candidate_rounds ("projectId", "createdAt" DESC);

-- Hidden per-round interview (AI rounds): excluded from interview lists.
-- Plain column, no FK: a second candidates<->interviews FK makes PostgREST embeds
-- (candidates -> interviews) ambiguous and breaks session lists.
ALTER TABLE public.interviews
  ADD COLUMN IF NOT EXISTS "roundOwnerCandidateId" uuid NULL;
ALTER TABLE public.interviews
  DROP CONSTRAINT IF EXISTS "interviews_roundOwnerCandidateId_fkey";
CREATE INDEX IF NOT EXISTS interviews_round_owner_idx
  ON public.interviews ("roundOwnerCandidateId") WHERE "roundOwnerCandidateId" IS NOT NULL;

-- Backfill: the latest Round 2 attempt of each candidate becomes round 2 (manual).
-- Earlier attempts stay reachable through round_two_interviews."rescheduledFromId".
INSERT INTO public.candidate_rounds
  ("organizationId", "projectId", "candidateId", "roundNumber", kind, "questionPlan", "roundTwoId", "createdBy", "createdAt")
SELECT DISTINCT ON (r."candidateId")
  r."organizationId", r."projectId", r."candidateId", 2, 'manual', r."questionPlan", r.id, r."hostUserId", r."createdAt"
FROM public.round_two_interviews r
ORDER BY r."candidateId", r."createdAt" DESC
ON CONFLICT DO NOTHING;

ALTER TABLE public.candidate_rounds ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.candidate_rounds TO service_role;

NOTIFY pgrst, 'reload schema';
