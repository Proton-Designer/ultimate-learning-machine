-- Concept map matches (card F3b): "these two ideas, from two of my books, are / are not the same", as answered by the person's own AI or by the person.
--
-- WHY: the concept map groups ideas by their words and stored vectors. On the person's request their AI is asked about close pairs, and the person can say
-- "not the same". Both answers must survive a reload, so the same question is not paid for twice and a rejected match stays rejected.
--
-- WHO: a signed-in person reads and changes only their own rows, and both lessons of a row must be their own: that is held twice, by the row rule
-- (user_id = the caller) and by the foreign keys (user_id, lesson) -> lessons(user_id, id), which no session, not even the server key, can get around.
-- A connector session (claim `ulm_connector: true`) cannot add, change or remove rows (same pattern as 20261202000300 / 000400). Signed-out people have no access.
--
-- DELETION: a row goes with either of its lessons (so also with a book) and with the account (public.purge_user_data deletes the auth user; every
-- foreign key here cascades). Nothing else to add to the purge.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.concept_matches (
  user_id uuid not null,
  lesson_a uuid not null,
  lesson_b uuid not null,
  same boolean not null,
  decided_by text not null,
  model text,
  decided_at timestamptz not null default now(),
  constraint concept_matches_pkey primary key (user_id, lesson_a, lesson_b),
  -- one row per pair, whichever way round it is asked
  constraint concept_matches_ordered check (lesson_a < lesson_b),
  constraint concept_matches_decided_by check (decided_by in ('ai', 'person')),
  constraint concept_matches_model_length check (model is null or length(model) <= 200),
  constraint concept_matches_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint concept_matches_lesson_a_fkey foreign key (user_id, lesson_a) references public.lessons (user_id, id) on delete cascade,
  constraint concept_matches_lesson_b_fkey foreign key (user_id, lesson_b) references public.lessons (user_id, id) on delete cascade
);

create index if not exists concept_matches_user_id_lesson_b_fkx on public.concept_matches (user_id, lesson_b);

alter table public.concept_matches enable row level security;

revoke all on public.concept_matches from anon, authenticated;
grant select, insert, update, delete on public.concept_matches to authenticated;
grant select, insert, update, delete on public.concept_matches to service_role;

drop policy if exists concept_matches_own_row on public.concept_matches;
create policy concept_matches_own_row on public.concept_matches to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists concept_matches_no_connector_insert on public.concept_matches;
create policy concept_matches_no_connector_insert on public.concept_matches as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists concept_matches_no_connector_update on public.concept_matches;
create policy concept_matches_no_connector_update on public.concept_matches as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists concept_matches_no_connector_delete on public.concept_matches;
create policy concept_matches_no_connector_delete on public.concept_matches as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
