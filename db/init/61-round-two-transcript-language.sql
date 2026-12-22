alter table public.round_two_interviews
  add column if not exists "transcriptLanguage" text not null default 'hinglish';

update public.round_two_interviews
set "transcriptLanguage" = 'hinglish'
where "transcriptLanguage" is null
   or "transcriptLanguage" not in ('hinglish', 'hindi', 'english');

alter table public.round_two_interviews
  drop constraint if exists round_two_interviews_transcript_language_check;

alter table public.round_two_interviews
  add constraint round_two_interviews_transcript_language_check
  check ("transcriptLanguage" in ('hinglish', 'hindi', 'english'));
