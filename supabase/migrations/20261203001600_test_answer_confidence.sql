-- A final test's answer keeps how sure the person said they were before seeing it (card "Confidence check in the feed and the final test").
--
-- WHY: the feature list asks to "rate how sure we are before the answer shows" and to flag what we thought we knew but didn't. A review session saved that;
-- a final test's answer could not: public.answer_book_test (file 20261203000400) had no way to pass it on to public.submit_review.
--
-- WHAT CHANGES: a second form of public.answer_book_test that also takes p_confidence (sure, think_so, guessing, or null) and saves it with the review. It
-- holds the rules; they are those of file 20261203000400 unchanged, the one added thing being that value. The earlier form (six arguments) stays and now
-- only calls this one with nothing said, so an app or an open test from before keeps working. p_confidence has NO default on purpose: with one, a call with
-- six arguments would fit both forms and the database could not choose.
--
-- WHO: as before. The new form runs with the owner's rights and starts with the same lines: not for a connector session, only for the signed-in person's own
-- test and question. The earlier form now runs with the caller's rights and has nothing of its own. Signed-out people may call neither.
--
-- NEEDS file 20261203000400. Safe to apply twice. Changes no table and no data. Running file 20261203000400 again afterwards puts its own six-argument form
-- back, which behaves the same.

-- Saves ONE answer of the caller's test: an ordinary review (public.submit_review, with how sure the person said they were) and the question's rating,
-- together or not at all. A question that has its rating already is not saved again. The last answer finishes the test and decides pass or fail.
create or replace function public.answer_book_test(p_test_id uuid, p_card_id uuid, p_rating smallint, p_elapsed_ms integer, p_answered_text text, p_next_state jsonb, p_confidence public.confidence_level) returns jsonb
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
  perform public.submit_review(p_card_id, null, p_rating, p_elapsed_ms, p_answered_text, null, null, p_next_state, p_confidence);
  update public.book_test_questions set rating = p_rating, answered_at = now() where test_id = p_test_id and card_id = p_card_id and user_id = caller;

  if exists (select 1 from public.book_test_questions where test_id = p_test_id and rating is null) then
    return jsonb_build_object('status', 'recorded', 'finished', false);
  end if;
  select count(*), count(*) filter (where rating >= 3) into total, good from public.book_test_questions where test_id = p_test_id;
  update public.book_tests set finished_at = now(), passed = good >= ceil(total * 0.8) where id = p_test_id and user_id = caller;
  return jsonb_build_object('status', 'recorded', 'finished', true);
end;
$$;

create or replace function public.answer_book_test(p_test_id uuid, p_card_id uuid, p_rating smallint, p_elapsed_ms integer, p_answered_text text, p_next_state jsonb) returns jsonb
  language sql security invoker
  set search_path to 'public', 'pg_temp'
  as $$
  select public.answer_book_test(p_test_id, p_card_id, p_rating, p_elapsed_ms, p_answered_text, p_next_state, null::public.confidence_level);
$$;

revoke all on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb, public.confidence_level) from public, anon;
revoke all on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb) from public, anon;
grant execute on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb, public.confidence_level) to authenticated, service_role;
grant execute on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb) to authenticated, service_role;
