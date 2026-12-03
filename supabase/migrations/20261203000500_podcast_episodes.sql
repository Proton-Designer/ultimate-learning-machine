-- Podcast mode (card F8): one part of a two-voice conversation a person's own AI wrote about up to four lessons of one of their books. The browser reads it
-- aloud with its own voices; only the text is stored.
--
-- WHY: so an episode survives a reload, can be listened to again and is not paid for twice.
--
-- WHO: a signed-in person reads and changes only their own rows, and the lesson a part hangs on (its first one) must be their own: held twice, by the row rule
-- (user_id = the caller) and by the foreign key (user_id, lesson_id) -> lessons(user_id, id), which no session, not even the server key, can get around.
-- A connector session (claim `ulm_connector: true`) can neither read nor change the table. Signed-out people have no access.
--
-- lesson_ids lists the one to four lessons the part talks about, the first being lesson_id. It only says which lessons need no new part; the rows it names are
-- read through the person's own row rules like any other.
--
-- DELETION: a part goes with its first lesson (so also with the book) and with the account (public.purge_user_data deletes the auth user; every foreign key
-- here cascades). Nothing else to add to the purge.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.podcast_episodes (
  user_id uuid not null,
  lesson_id uuid not null,
  lesson_ids uuid[] not null,
  title text not null,
  script text not null,
  made_at timestamptz not null default now(),
  constraint podcast_episodes_pkey primary key (user_id, lesson_id),
  constraint podcast_episodes_lessons check (array_ndims(lesson_ids) = 1 and cardinality(lesson_ids) between 1 and 4 and lesson_ids[1] = lesson_id and array_position(lesson_ids, null) is null),
  constraint podcast_episodes_title_length check (length(btrim(title)) > 0 and length(title) <= 200),
  constraint podcast_episodes_script_length check (length(btrim(script)) > 0 and length(script) <= 8000),
  constraint podcast_episodes_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint podcast_episodes_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);

alter table public.podcast_episodes enable row level security;

revoke all on public.podcast_episodes from anon, authenticated;
grant select, insert, update, delete on public.podcast_episodes to authenticated;
grant select, insert, update, delete on public.podcast_episodes to service_role;

drop policy if exists podcast_episodes_own_row on public.podcast_episodes;
create policy podcast_episodes_own_row on public.podcast_episodes to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists podcast_episodes_no_connector on public.podcast_episodes;
create policy podcast_episodes_no_connector on public.podcast_episodes as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
