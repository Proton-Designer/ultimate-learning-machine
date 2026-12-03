-- "My Desired Self" (card F24, part 1): the person names a side of themselves (for example "charisma") that a book feeds; the book's points count there.
--
-- WHY: so points can be shown per goal. The points themselves are worked out from saved answers (lib/self-mastery/xp): none are stored here.
--
-- TABLE: book_goals holds at most one goal per book, in the person's own words. Nothing is sent to any other app.
--
-- WHO: a signed-in person reads and writes only their own rows; the book must be their own, held twice: by the row rule (user_id = the caller) and by the
-- foreign key (user_id, book_id) -> books, which no session, not even the server key, can get around. Only the goal of a row can be changed. A connector
-- session (claim `ulm_connector: true`) can neither read nor change the table. Signed-out people have no access.
--
-- DELETION: a goal goes with its book and with the account (public.purge_user_data deletes the auth user; every foreign key here cascades).
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.book_goals (
  user_id uuid not null,
  book_id uuid not null,
  goal text not null,
  constraint book_goals_pkey primary key (user_id, book_id),
  constraint book_goals_goal_length check (length(btrim(goal, E' \t\r\n')) > 0 and length(goal) <= 40),
  constraint book_goals_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_goals_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);

alter table public.book_goals enable row level security;

revoke all on public.book_goals from anon, authenticated;
grant select, insert, delete on public.book_goals to authenticated;
grant update (goal) on public.book_goals to authenticated;
grant select, insert, update, delete on public.book_goals to service_role;

drop policy if exists book_goals_own_row on public.book_goals;
create policy book_goals_own_row on public.book_goals to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists book_goals_no_connector on public.book_goals;
create policy book_goals_no_connector on public.book_goals as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
