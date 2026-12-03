-- Audio stories (card F5): the short made-up story a person's own AI wrote for one of their lessons. The browser reads it aloud; only the text is stored.
--
-- WHY: so a story survives a reload, can be listened to again and is not paid for twice.
--
-- WHO: a signed-in person reads and changes only their own rows, and the lesson of a story must be their own: held twice, by the row rule
-- (user_id = the caller) and by the foreign key (user_id, lesson_id) -> lessons(user_id, id), which no session, not even the server key, can get around.
-- A connector session (claim `ulm_connector: true`) can neither read nor change the table. Signed-out people have no access.
--
-- DELETION: a story goes with its lesson (so also with the book) and with the account (public.purge_user_data deletes the auth user; every foreign key
-- here cascades). Nothing else to add to the purge.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.lesson_stories (
  user_id uuid not null,
  lesson_id uuid not null,
  title text not null,
  story text not null,
  made_at timestamptz not null default now(),
  constraint lesson_stories_pkey primary key (user_id, lesson_id),
  constraint lesson_stories_title_length check (length(btrim(title)) > 0 and length(title) <= 200),
  constraint lesson_stories_story_length check (length(btrim(story)) > 0 and length(story) <= 4000),
  constraint lesson_stories_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint lesson_stories_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);

-- the Stories list reads a person's newest stories first
create index if not exists lesson_stories_user_made_at_idx on public.lesson_stories (user_id, made_at desc);

alter table public.lesson_stories enable row level security;

revoke all on public.lesson_stories from anon, authenticated;
grant select, insert, update, delete on public.lesson_stories to authenticated;
grant select, insert, update, delete on public.lesson_stories to service_role;

drop policy if exists lesson_stories_own_row on public.lesson_stories;
create policy lesson_stories_own_row on public.lesson_stories to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists lesson_stories_no_connector on public.lesson_stories;
create policy lesson_stories_no_connector on public.lesson_stories as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
