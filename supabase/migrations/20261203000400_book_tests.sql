-- The final test of a book ("boss fight", card F7): one mixed test per book that marks it as mastered.
--
-- WHY: the results have to be kept (the mastered date, the missed ideas, the wait before another try), and pass or fail must be decided by the database
-- from the answers, never by the browser and never by opening a page.
--
-- HOW AN ANSWER IS SAVED: through public.submit_review, the same function a review session uses, so a test answer is an ordinary review and moves the
-- card's schedule. answer_book_test calls it and stores the rating on the question in ONE transaction, while holding the test's row: a question that
-- already has a rating is answered "already" and nothing is saved again (retry, double press, two tabs).
--
-- WHO: a signed-in person READS only their own tests. Nobody but the server key writes the tables: every change goes through start_book_test and
-- answer_book_test, which act only for the caller. A connector session (claim `ulm_connector: true`) can neither read the tables nor call the two
-- functions that write (inside them the row rules do not apply, so each starts with the guard line). Signed-out people have no access.
--
-- THE RULES (the screen says them; change both together, lib/self-mastery/book-test/rules.ts):
--   an IDEA is an active lesson, of a ready book not in the bin, with at least one card that is not paused;
--   it is LEARNED when one of those cards was last rated Good or Easy;
--   the test opens when the book has at least 3 ideas and at least 8 in 10 of them (rounded up, never fewer than 3) are learned;
--   it asks up to 12 learned ideas, one question each, in random order;
--   it is passed with at least 8 in 10 (rounded up) rated Good or Easy; after a fail, the next try starts 24 hours later at the earliest.
--
-- DELETION: a test goes with its book and with the account; a question goes with its card or lesson (public.purge_user_data deletes the auth user;
-- every foreign key here cascades). A book in the bin keeps its tests.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.book_tests (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  book_id uuid not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  passed boolean,
  constraint book_tests_pkey primary key (id),
  constraint book_tests_user_id_id_key unique (user_id, id),
  constraint book_tests_finished_pair check ((finished_at is null) = (passed is null)),
  constraint book_tests_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_tests_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);
-- at most one unfinished test per person and book
create unique index if not exists book_tests_one_open_idx on public.book_tests (user_id, book_id) where finished_at is null;
create index if not exists book_tests_user_book_idx on public.book_tests (user_id, book_id, started_at desc);

create table if not exists public.book_test_questions (
  user_id uuid not null,
  test_id uuid not null,
  card_id uuid not null,
  lesson_id uuid not null,
  position integer not null,
  rating smallint,
  answered_at timestamptz,
  constraint book_test_questions_pkey primary key (test_id, card_id),
  constraint book_test_questions_one_per_idea unique (test_id, lesson_id),
  constraint book_test_questions_rating check (rating between 1 and 4),
  constraint book_test_questions_answered_pair check ((rating is null) = (answered_at is null)),
  constraint book_test_questions_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_test_questions_test_fkey foreign key (user_id, test_id) references public.book_tests (user_id, id) on delete cascade,
  constraint book_test_questions_card_fkey foreign key (user_id, card_id) references public.cards (user_id, id) on delete cascade,
  constraint book_test_questions_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);
create index if not exists book_test_questions_user_test_idx on public.book_test_questions (user_id, test_id);
create index if not exists book_test_questions_user_card_idx on public.book_test_questions (user_id, card_id);
create index if not exists book_test_questions_user_lesson_idx on public.book_test_questions (user_id, lesson_id);

alter table public.book_tests enable row level security;
alter table public.book_test_questions enable row level security;

revoke all on public.book_tests from anon, authenticated;
revoke all on public.book_test_questions from anon, authenticated;
grant select on public.book_tests to authenticated;
grant select on public.book_test_questions to authenticated;
grant select, insert, update, delete on public.book_tests to service_role;
grant select, insert, update, delete on public.book_test_questions to service_role;

drop policy if exists book_tests_own_row on public.book_tests;
create policy book_tests_own_row on public.book_tests for select to authenticated using (user_id = auth.uid());
drop policy if exists book_test_questions_own_row on public.book_test_questions;
create policy book_test_questions_own_row on public.book_test_questions for select to authenticated using (user_id = auth.uid());

drop policy if exists book_tests_no_connector on public.book_tests;
create policy book_tests_no_connector on public.book_tests as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists book_test_questions_no_connector on public.book_test_questions;
create policy book_test_questions_no_connector on public.book_test_questions as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- The caller's ideas of one book, and whether each is learned. Nothing for a book that is not theirs, not ready or in the bin.
create or replace function public.book_test_ideas(p_book_id uuid) returns table (lesson_id uuid, learned boolean)
  language sql stable
  set search_path to 'public', 'pg_temp'
  as $$
  select l.id,
         exists (select 1 from public.cards c join public.card_states s on s.card_id = c.id and s.user_id = c.user_id
                  where c.lesson_id = l.id and c.user_id = l.user_id and c.suspended_at is null and s.last_rating >= 3)
    from public.lessons l
    join public.books b on b.id = l.book_id and b.user_id = l.user_id
   where l.book_id = p_book_id and l.user_id = auth.uid() and l.status = 'active' and b.status = 'ready' and b.deleted_at is null
     and exists (select 1 from public.cards c where c.lesson_id = l.id and c.user_id = l.user_id and c.suspended_at is null);
$$;

-- What the book page says about the final test. Reads only. Null for a book that is not the caller's, not ready or in the bin.
create or replace function public.book_test_overview(p_book_id uuid) returns jsonb
  language plpgsql stable
  set search_path to 'public', 'pg_temp'
  as $$
declare
  caller uuid := auth.uid();
  ideas integer;
  learned_ideas integer;
begin
  if caller is null or not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    return null;
  end if;
  select count(*), count(*) filter (where i.learned) into ideas, learned_ideas from public.book_test_ideas(p_book_id) i;
  return jsonb_build_object(
    'ideas', ideas,
    'learned', learned_ideas,
    'needed', greatest(3, ceil(ideas * 0.8))::integer,
    'open_test', (select t.id from public.book_tests t where t.user_id = caller and t.book_id = p_book_id and t.finished_at is null
                    and exists (select 1 from public.book_test_questions q where q.test_id = t.id and q.rating is null)),
    'mastered_at', (select min(t.finished_at) from public.book_tests t where t.user_id = caller and t.book_id = p_book_id and t.passed),
    'failed_test', (select t.id from public.book_tests t where t.user_id = caller and t.book_id = p_book_id and t.passed = false order by t.finished_at desc limit 1),
    'retry_at', (select max(t.finished_at) + interval '24 hours' from public.book_tests t
                  where t.user_id = caller and t.book_id = p_book_id and t.passed = false and t.finished_at > now() - interval '24 hours')
  );
end;
$$;

-- Starts the caller's final test of one book, or gives back the unfinished one (a second press, a second tab). The database picks the questions.
create or replace function public.start_book_test(p_book_id uuid) returns uuid
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
  as $$
declare
  caller uuid := auth.uid();
  open_test uuid;
  new_test uuid;
  ideas integer;
  learned_ideas integer;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'start_book_test: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'start_book_test: no authenticated user';
  end if;
  if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'start_book_test: book not available';
  end if;
  -- two presses at the same moment wait for each other
  perform pg_advisory_xact_lock(hashtextextended('book_test:' || caller::text || ':' || p_book_id::text, 0));

  select id into open_test from public.book_tests where user_id = caller and book_id = p_book_id and finished_at is null for update;
  if open_test is not null then
    if exists (select 1 from public.book_test_questions where test_id = open_test and rating is null) then
      return open_test;
    end if;
    -- its remaining questions went away with their cards: it can never be finished
    delete from public.book_tests where id = open_test and user_id = caller;
  end if;
  if exists (select 1 from public.book_tests where user_id = caller and book_id = p_book_id and passed) then
    raise exception 'start_book_test: already mastered';
  end if;
  if exists (select 1 from public.book_tests where user_id = caller and book_id = p_book_id and passed = false and finished_at > now() - interval '24 hours') then
    raise exception 'start_book_test: wait';
  end if;
  select count(*), count(*) filter (where i.learned) into ideas, learned_ideas from public.book_test_ideas(p_book_id) i;
  if ideas < 3 or learned_ideas < greatest(3, ceil(ideas * 0.8)) then
    raise exception 'start_book_test: not ready';
  end if;

  insert into public.book_tests (user_id, book_id) values (caller, p_book_id) returning id into new_test;
  with chosen as (
    select i.lesson_id from public.book_test_ideas(p_book_id) i where i.learned order by random() limit 12
  ), picked as (
    -- one question per idea, at random among the cards already met, plus a scenario question that its recall and why have opened
    select distinct on (c.lesson_id) c.lesson_id, c.id as card_id
      from chosen
      join public.cards c on c.lesson_id = chosen.lesson_id and c.user_id = caller and c.suspended_at is null
      join public.card_states s on s.card_id = c.id and s.user_id = caller
     where s.state <> 'new'
        or (c.prompt_type = 'application' and not exists (
              select 1 from public.cards base join public.card_states bs on bs.card_id = base.id and bs.user_id = caller
               where base.lesson_id = c.lesson_id and base.user_id = caller and base.suspended_at is null and base.prompt_type <> 'application'
                 and coalesce(bs.last_rating, 0) < 3))
     order by c.lesson_id, random()
  )
  insert into public.book_test_questions (user_id, test_id, card_id, lesson_id, position)
  select caller, new_test, p.card_id, p.lesson_id, row_number() over (order by random()) from picked p;
  return new_test;
end;
$$;

-- Saves ONE answer of the caller's test: an ordinary review (public.submit_review) and the question's rating, together or not at all. A question that has
-- its rating already is not saved again. The last answer finishes the test and decides pass or fail.
create or replace function public.answer_book_test(p_test_id uuid, p_card_id uuid, p_rating smallint, p_elapsed_ms integer, p_answered_text text, p_next_state jsonb) returns jsonb
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
  as $$
declare
  caller uuid := auth.uid();
  test public.book_tests;
  question public.book_test_questions;
  total integer;
  good integer;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'answer_book_test: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'answer_book_test: no authenticated user';
  end if;
  if p_rating is null or p_rating not between 1 and 4 then
    raise exception 'answer_book_test: rating must be 1..4';
  end if;
  select * into test from public.book_tests where id = p_test_id and user_id = caller for update;
  if not found then
    raise exception 'answer_book_test: test not found';
  end if;
  select * into question from public.book_test_questions where test_id = p_test_id and card_id = p_card_id and user_id = caller;
  if not found then
    raise exception 'answer_book_test: not a question of this test';
  end if;
  if question.rating is not null then
    return jsonb_build_object('status', 'already', 'finished', test.finished_at is not null);
  end if;
  if not exists (select 1 from public.books where id = test.book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'answer_book_test: book not available';
  end if;

  -- inside this function the row rules do not apply; submit_review itself only touches the caller's own card
  perform public.submit_review(p_card_id, null, p_rating, p_elapsed_ms, p_answered_text, null, null, p_next_state);
  update public.book_test_questions set rating = p_rating, answered_at = now() where test_id = p_test_id and card_id = p_card_id and user_id = caller;

  if exists (select 1 from public.book_test_questions where test_id = p_test_id and rating is null) then
    return jsonb_build_object('status', 'recorded', 'finished', false);
  end if;
  select count(*), count(*) filter (where rating >= 3) into total, good from public.book_test_questions where test_id = p_test_id;
  update public.book_tests set finished_at = now(), passed = good >= ceil(total * 0.8) where id = p_test_id and user_id = caller;
  return jsonb_build_object('status', 'recorded', 'finished', true);
end;
$$;

revoke all on function public.book_test_ideas(uuid) from public, anon;
revoke all on function public.book_test_overview(uuid) from public, anon;
revoke all on function public.start_book_test(uuid) from public, anon;
revoke all on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb) from public, anon;
grant execute on function public.book_test_ideas(uuid) to authenticated, service_role;
grant execute on function public.book_test_overview(uuid) to authenticated, service_role;
grant execute on function public.start_book_test(uuid) to authenticated, service_role;
grant execute on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb) to authenticated, service_role;
