-- WhatsApp number for a panel member (org member or outside guest). NULL = email only.
-- Idempotent: safe to re-run.
ALTER TABLE public.round_two_participants
  ADD COLUMN IF NOT EXISTS phone text;

NOTIFY pgrst, 'reload schema';
