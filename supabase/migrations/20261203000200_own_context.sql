-- Examples from the person's own world (card F4): what a person writes about themselves ("About you"), and the examples their own AI made for a lesson.
--
-- WHY: a lesson can be explained with an example from the person's work. Their few lines about role, businesses and goals are kept so they type them once;
-- an example is kept so it survives a reload and is not paid for twice.
--
-- WHO: a signed-in person reads and changes only their own rows, and the lesson of an example must be their own: held twice, by the row rule
-- (user_id = the caller) and by the foreign key (user_id, lesson_id) -> lessons(user_id, id), which no session, not even the server key, can get around.
-- A connector session (claim `ulm_connector: true`) can neither read nor change either table: this is personal text that no connected app was given.
-- Signed-out people have no access.
--
-- DELETION: an example goes with its lesson (so also with the book); both tables go with the account (public.purge_user_data deletes the auth user; every
-- foreign key here cascades). Nothing else to add to the purge.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.user_context (
  user_id uuid not null,
  role text not null default '',
  businesses text not null default '',
  goals text not null default '',
  updated_at timestamptz not null default now(),
  constraint user_context_pkey primary key (user_id),
  constraint user_context_role_length check (length(role) <= 200),
  constraint user_context_businesses_length check (length(businesses) <= 1000),
  constraint user_context_goals_length check (length(goals) <= 1000),
  constraint user_context_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

create table if not exists public.lesson_examples (
  user_id uuid not null,
  lesson_id uuid not null,
  example text not null,
  made_at timestamptz not null default now(),
  constraint lesson_examples_pkey primary key (user_id, lesson_id),
  constraint lesson_examples_example_length check (length(btrim(example)) > 0 and length(example) <= 2000),
  constraint lesson_examples_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint lesson_examples_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);

alter table public.user_context enable row level security;
alter table public.lesson_examples enable row level security;

revoke all on public.user_context from anon, authenticated;
revoke all on public.lesson_examples from anon, authenticated;
grant select, insert, update, delete on public.user_context to authenticated;
grant select, insert, update, delete on public.user_context to service_role;
grant select, insert, update, delete on public.lesson_examples to authenticated;
grant select, insert, update, delete on public.lesson_examples to service_role;

drop policy if exists user_context_own_row on public.user_context;
create policy user_context_own_row on public.user_context to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists lesson_examples_own_row on public.lesson_examples;
create policy lesson_examples_own_row on public.lesson_examples to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists user_context_no_connector on public.user_context;
create policy user_context_no_connector on public.user_context as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists lesson_examples_no_connector on public.lesson_examples;
create policy lesson_examples_no_connector on public.lesson_examples as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
