-- Round 2: per-criterion interviewer notes on the panel scorecard (marks sit beside the AI analysis).
-- criterionNotes = { "<rubric criterion>": "<note>" }; sanitised in the app (known criteria, ≤ 2000 chars each).
-- Builds on 46-round-two.sql / 52-round-two-tasks-feedback.sql. Idempotent: safe to re-run.
ALTER TABLE public.round_two_scorecards
  ADD COLUMN IF NOT EXISTS "criterionNotes" jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.round_two_scorecards DROP CONSTRAINT IF EXISTS round_two_scorecards_criterion_notes_check;
ALTER TABLE public.round_two_scorecards
  ADD CONSTRAINT round_two_scorecards_criterion_notes_check CHECK (jsonb_typeof("criterionNotes") = 'object');

ALTER TABLE public.round_two_scorecards ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.round_two_scorecards TO service_role;

NOTIFY pgrst, 'reload schema';
