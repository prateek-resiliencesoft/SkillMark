-- Round 2: coding / drawing questions the panel saves for later in one interview.
-- Idempotent: safe to re-run.
CREATE TABLE IF NOT EXISTS public.round_two_saved_tasks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "roundTwoId"    uuid NOT NULL REFERENCES public.round_two_interviews(id) ON DELETE CASCADE,
  task            jsonb NOT NULL,
  "createdBy"     uuid NULL,
  "createdAt"     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS round_two_saved_tasks_room_idx
  ON public.round_two_saved_tasks ("roundTwoId", "createdAt");

ALTER TABLE public.round_two_saved_tasks ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.round_two_saved_tasks TO service_role;

NOTIFY pgrst, 'reload schema';
