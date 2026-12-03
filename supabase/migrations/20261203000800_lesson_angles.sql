-- More on an idea (card F17): what a person's own AI wrote about one of their lessons when they pressed for it: a full lesson, an analogy, a worked
-- example, or when the idea does not work. One row per person, lesson and kind; writing again replaces it.
--
-- WHY: so it survives a reload and is not paid for twice.
--
-- WHO: a signed-in person reads and changes only their own rows, and the lesson of a row must be their own: held twice, by the row rule
-- (user_id = the caller) and by the foreign key (user_id, lesson_id) -> lessons(user_id, id), which no session, not even the server key, can get around.
-- A connector session (claim `ulm_connector: true`) can neither read nor change the table. Signed-out people have no access.
--
-- DELETION: a row goes with its lesson (so also with the book) and with the account (public.purge_user_data deletes the auth user; every foreign key
-- here cascades). Nothing else to add to the purge.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.lesson_angles (
  user_id uuid not null,
  lesson_id uuid not null,
  kind text not null,
  content jsonb not null,
  made_at timestamptz not null default now(),
  constraint lesson_angles_pkey primary key (user_id, lesson_id, kind),
  constraint lesson_angles_kind check (kind in ('full', 'analogy', 'example', 'limits')),
  constraint lesson_angles_content check (jsonb_typeof(content) = 'object' and length(content::text) <= 20000),
  constraint lesson_angles_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint lesson_angles_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);

alter table public.lesson_angles enable row level security;

revoke all on public.lesson_angles from anon, authenticated;
grant select, insert, update, delete on public.lesson_angles to authenticated;
grant select, insert, update, delete on public.lesson_angles to service_role;

drop policy if exists lesson_angles_own_row on public.lesson_angles;
create policy lesson_angles_own_row on public.lesson_angles to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists lesson_angles_no_connector on public.lesson_angles;
create policy lesson_angles_no_connector on public.lesson_angles as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
