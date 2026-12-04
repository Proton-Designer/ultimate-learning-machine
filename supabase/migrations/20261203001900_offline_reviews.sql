-- Practice without internet is saved when the person is back online (card "Offline practice is saved when back online").
--
-- WHY: the download for use without internet showed cards and answers but saved nothing, so practising there changed no review.
--
-- WHAT: reviews.practice_id, an id the browser makes at the press of a rating, unique per person; and public.submit_offline_review, which saves ONE such
-- rating as an ordinary review AT THE TIME IT WAS PRACTISED. The same id is never saved twice: a retry, a second tab or a lost answer gets "already".
-- It answers, and writes nothing, when the rating can't count: 'gone' (no such card of the caller, or its book is in the bin), 'paused', 'reviewed_since'
-- (the card has a review at or after that time: a newer review is never overwritten), 'bad_time' (in the future, or more than 31 days ago).
-- The next date comes from the app's server, computed with the same scheduler as every other review; the same rules as public.submit_review hold for it,
-- except that it may already be due (the practice was a while ago).
--
-- WHO: runs with the caller's own rights: the existing row rules of reviews and card_states apply unchanged. Not for a connector session. Signed-out
-- people may not call it. No new table and no new policy.
--
-- Safe to apply twice. Changes no row and no earlier file. The app works without it: kept ratings stay in the browser until it is applied.

alter table public.reviews add column if not exists practice_id uuid;
create unique index if not exists reviews_user_practice_id_key on public.reviews (user_id, practice_id) where practice_id is not null;
comment on column public.reviews.practice_id is 'Set on a review practised without internet: the id made in the browser at the press, so that it is saved once.';

create or replace function public.submit_offline_review(p_practice_id uuid, p_card_id uuid, p_rating smallint, p_elapsed_ms integer, p_reviewed_at timestamptz, p_next_state jsonb) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  prev public.card_states;
  paused boolean;
  new_reps int;
  new_stability real;
  new_difficulty real;
  new_due_at timestamptz;
  new_state public.fsrs_state;
  new_learning_steps int;
  retention real;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'submit_offline_review: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'submit_offline_review: no authenticated user';
  end if;
  if p_practice_id is null then
    raise exception 'submit_offline_review: a practice id is required';
  end if;
  if p_rating is null or p_rating not between 1 and 4 then
    raise exception 'submit_offline_review: rating must be 1..4';
  end if;
  -- asked first: a rating that is saved already stays "already", whatever happened to the card afterwards
  if exists (select 1 from public.reviews where user_id = caller and practice_id = p_practice_id) then
    return 'already';
  end if;
  if p_reviewed_at is null or p_reviewed_at > now() or p_reviewed_at < now() - interval '31 days' then
    return 'bad_time';
  end if;

  select * into prev from public.card_states where card_id = p_card_id and user_id = caller for update;
  if not found then
    return 'gone';
  end if;
  -- and again now that nobody else can be saving a review of this card: the other tab may just have saved this very rating
  if exists (select 1 from public.reviews where user_id = caller and practice_id = p_practice_id) then
    return 'already';
  end if;
  if public.book_is_deleted(prev.book_id) then
    return 'gone';
  end if;
  select suspended_at is not null into paused from public.cards where id = p_card_id and user_id = caller;
  if paused is null then
    return 'gone';
  end if;
  if paused then
    return 'paused';
  end if;
  if prev.last_review_at is not null and prev.last_review_at >= p_reviewed_at then
    return 'reviewed_since';
  end if;

  new_reps       := (p_next_state->>'reps')::int;
  new_stability  := (p_next_state->>'stability')::real;
  new_difficulty := (p_next_state->>'difficulty')::real;
  new_due_at     := (p_next_state->>'due_at')::timestamptz;
  new_state      := (p_next_state->>'state')::public.fsrs_state;
  new_learning_steps := (p_next_state->>'learning_steps')::int;
  if new_reps is null or new_reps <> prev.reps + 1 then
    raise exception 'submit_offline_review: reps must increase by exactly 1 (was %, proposed %)', prev.reps, new_reps;
  end if;
  if new_stability is null or new_stability <= 0 then
    raise exception 'submit_offline_review: stability must be > 0 (proposed %)', new_stability;
  end if;
  if new_due_at is null or new_due_at <= p_reviewed_at then
    raise exception 'submit_offline_review: due_at must be after the practice (proposed %)', new_due_at;
  end if;
  if new_state is null or (prev.state = 'new' and new_state not in ('learning', 'review')) then
    raise exception 'submit_offline_review: illegal state';
  end if;
  if new_learning_steps is null then
    raise exception 'submit_offline_review: learning_steps is required in p_next_state';
  end if;

  insert into public.user_settings (user_id) values (caller) on conflict (user_id) do nothing;
  select desired_retention into retention from public.user_settings where user_id = caller;
  insert into public.user_stats (user_id) values (caller) on conflict (user_id) do nothing;

  begin
    insert into public.reviews (
      card_id, rating, elapsed_ms, state_before, stability_before, difficulty_before, stability_after, difficulty_after, scheduled_days,
      state_after, learning_steps_after, request_retention, reviewed_at, practice_id
    ) values (
      p_card_id, p_rating, least(greatest(coalesce(p_elapsed_ms, 0), 0), 3600000), prev.state, prev.stability, prev.difficulty, new_stability, new_difficulty,
      extract(epoch from (new_due_at - p_reviewed_at)) / 86400.0, new_state, new_learning_steps, retention, p_reviewed_at, p_practice_id
    );
  exception when unique_violation then
    return 'already';
  end;

  update public.card_states set
    stability = new_stability,
    difficulty = new_difficulty,
    due_at = new_due_at,
    reps = new_reps,
    lapses = case when p_rating = 1 and prev.state = 'review' then prev.lapses + 1 else prev.lapses end,
    state = new_state,
    learning_steps = new_learning_steps,
    last_review_at = p_reviewed_at,
    last_rating = p_rating
  where card_id = p_card_id and user_id = caller;

  update public.user_stats set total_reviews = total_reviews + 1 where user_id = caller;

  return 'saved';
end;
$$;

revoke all on function public.submit_offline_review(uuid, uuid, smallint, integer, timestamptz, jsonb) from public, anon;
grant execute on function public.submit_offline_review(uuid, uuid, smallint, integer, timestamptz, jsonb) to authenticated, service_role;
