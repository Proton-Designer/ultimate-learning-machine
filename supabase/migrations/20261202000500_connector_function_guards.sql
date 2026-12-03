-- Connector sessions cannot call these database functions: they would let an AI app delete, restore or finish things the person did, restart book
-- processing, or use up the person's allowances. (Card 14c1b; the table rules for the connector are in 20261202000300 and 20261202000400.)
--
-- WHY: the functions below are granted to every signed-in session, and a connector session is one (role authenticated, sub = the person), so it can
-- call them directly. The signed session carries the claim `ulm_connector: true` (lib/mcp/session.ts); each function now starts with a guard line
-- that refuses a session with that claim, with SQLSTATE 42501 and the text "<name>: not for connector sessions". The person's own browser session
-- (no claim) and the server's service key are not affected.
--
-- HOW: every function is redefined with CREATE OR REPLACE, copied EXACTLY from the earlier file; the ONLY addition is the guard block at the top of
-- the body (the first line after `begin`). Language, security mode, search_path, owner and rights stay as they were (CREATE OR REPLACE keeps the
-- owner and the grants). __tests__/connector-function-guards.test.ts compares each new definition with the old one so nothing else can change.
-- start_session and submit_review are NOT here: they are refused for connector sessions already (their insert into user_settings, 20261202000400).
-- The agent-job functions (claim, submit, finish, fail, enqueue, cancel) are NOT here: they come with the job tools and the scopes in the session.
-- Read-only helpers (get_session_queue, book_is_deleted, match_source_chunks) stay open.
--
-- Safe to apply twice (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.delete_book(p_book_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  caller uuid := auth.uid();
  target public.books;
  review_count int;
  hard_deleted boolean;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'delete_book: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'delete_book: no authenticated user';
  end if;

  select * into target from public.books where id = p_book_id for update;
  if not found or target.user_id <> caller then
    raise exception 'delete_book: book % not found for caller', p_book_id;
  end if;
  if target.deleted_at is not null then
    raise exception 'delete_book: book % is already deleted', p_book_id;
  end if;

  select count(*) into review_count from public.reviews where book_id = p_book_id;

  if review_count = 0
     and not exists (select 1 from public.lesson_promotions p join public.lessons l on l.id = p.lesson_id where l.book_id = p_book_id and l.user_id = caller)
     and not exists (select 1 from public.self_explanations s join public.lessons l on l.id = s.lesson_id where l.book_id = p_book_id and l.user_id = caller) then
    delete from public.books where id = p_book_id;
    hard_deleted := true;
  else
    update public.books set deleted_at = now() where id = p_book_id;
    hard_deleted := false;
  end if;

  return jsonb_build_object(
    'book_id', p_book_id,
    'hard_deleted', hard_deleted,
    'review_count', review_count,
    'storage_path', target.file_path
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.restore_book(p_book_id uuid) RETURNS public.books
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  caller uuid := auth.uid();
  result public.books;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'restore_book: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'restore_book: no authenticated user';
  end if;

  update public.books set deleted_at = null
    where id = p_book_id and user_id = caller and deleted_at is not null
    returning * into result;

  if not found then
    raise exception 'restore_book: book % not found, not owned by caller, or not deleted', p_book_id;
  end if;

  return result;
end;
$$;

CREATE OR REPLACE FUNCTION public.complete_session(p_session_id uuid, p_book_strengths jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    AS $_$
declare
  caller uuid := auth.uid();
  sess public.study_sessions;
  stats public.user_stats;
  gap_days int;
  used_freeze boolean := false;
  freeze_consumed jsonb := null;
  effortful_win jsonb := null;
  v_book record;
  v_review record;
  v_deck_hit boolean;
  v_book_id uuid;
  v_strength numeric;
  v_book_title text;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'complete_session: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'complete_session: no authenticated user';
  end if;

  insert into public.user_stats (user_id) values (caller) on conflict (user_id) do nothing;

  select * into sess from public.study_sessions
    where id = p_session_id and user_id = caller
    for update;

  if not found then
    raise exception 'complete_session: session % not found for caller', p_session_id;
  end if;

  if sess.ended_at is not null then
    select * into stats from public.user_stats where user_id = caller;
    return to_jsonb(stats) || jsonb_build_object('freeze_consumed', null, 'effortful_win', null);
  end if;

  update public.study_sessions set ended_at = now()
    where id = p_session_id;

  select * into stats from public.user_stats where user_id = caller for update;

  if stats.last_session_date is null then
    gap_days := null;
  else
    gap_days := sess.local_date - stats.last_session_date;
  end if;

  if gap_days is null or gap_days = 0 then
    if stats.current_streak = 0 then
      stats.current_streak := 1;
    end if;
  elsif gap_days = 1 then
    stats.current_streak := stats.current_streak + 1;
  elsif gap_days > 1 and stats.freezes_available > 0 and gap_days - 1 <= stats.freezes_available then
    stats.freezes_available := stats.freezes_available - (gap_days - 1);
    stats.freezes_used_total := stats.freezes_used_total + (gap_days - 1);
    stats.current_streak := stats.current_streak + 1;
    used_freeze := true;
  else
    stats.current_streak := 1;
  end if;

  stats.longest_streak := greatest(stats.longest_streak, stats.current_streak);

  stats.total_sessions := stats.total_sessions + 1;

  if gap_days is null or gap_days <> 0 then
    if stats.week_start_date is null or sess.local_date >= stats.week_start_date + 7 then
      stats.week_start_date := sess.local_date - extract(dow from sess.local_date)::int;
      stats.sessions_this_week := 1;
    else
      stats.sessions_this_week := stats.sessions_this_week + 1;
    end if;
  end if;

  stats.last_session_date := sess.local_date;

  if stats.sessions_this_week = 7 and stats.freezes_available < 3 then
    stats.freezes_available := stats.freezes_available + 1;
  end if;

  update public.user_stats set
    current_streak = stats.current_streak,
    longest_streak = stats.longest_streak,
    freezes_available = stats.freezes_available,
    freezes_used_total = stats.freezes_used_total,
    last_session_date = stats.last_session_date,
    total_sessions = stats.total_sessions,
    week_start_date = stats.week_start_date,
    sessions_this_week = stats.sessions_this_week
  where user_id = caller;

  if used_freeze then
    freeze_consumed := jsonb_build_object(
      'count', gap_days - 1,
      'freezesRemaining', stats.freezes_available
    );
  end if;

  if effortful_win is null then
    select r.card_id, c.lesson_id, c.prompt
      into v_review
      from public.reviews r
      join public.cards c on c.id = r.card_id
      where r.session_id = p_session_id
        and r.user_id = caller
        and r.rating in (3, 4)
        and exists (
          select 1 from public.reviews prior
          where prior.card_id = r.card_id
            and prior.user_id = caller
            and prior.rating = 1
            and prior.reviewed_at < r.reviewed_at
        )
      order by r.reviewed_at asc
      limit 1;
    if found then
      effortful_win := jsonb_build_object(
        'kind', 'recovered_card',
        'cardId', v_review.card_id,
        'lessonId', v_review.lesson_id,
        'prompt', v_review.prompt
      );
    end if;
  end if;

  if effortful_win is null and gap_days is not null and gap_days >= 2 then
    effortful_win := jsonb_build_object('kind', 'comeback', 'gapDays', gap_days);
  end if;

  if effortful_win is null then
    for v_book_id, v_strength in
      select key::uuid, value::numeric
      from jsonb_each_text(coalesce(p_book_strengths, '{}'::jsonb))
      where key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and value ~ '^[0-9]*\.?[0-9]+$'
    loop
      exit when effortful_win is not null;
      continue when v_strength < 0.8;
      v_book_title := null;
      update public.books set milestone_80_at = now()
        where id = v_book_id and user_id = caller and milestone_80_at is null
        returning title into v_book_title;
      if v_book_title is not null then
        effortful_win := jsonb_build_object(
          'kind', 'book_milestone',
          'bookId', v_book_id,
          'bookTitle', v_book_title,
          'strength', v_strength
        );
      end if;
    end loop;
  end if;

  if effortful_win is null then
    select r.card_id, c.lesson_id, c.prompt, r.elapsed_ms
      into v_review
      from public.reviews r
      join public.cards c on c.id = r.card_id
      where r.session_id = p_session_id
        and r.user_id = caller
        and r.rating in (3, 4)
        and r.elapsed_ms is not null
        and r.elapsed_ms > 30000
      order by r.elapsed_ms desc
      limit 1;
    if found then
      effortful_win := jsonb_build_object(
        'kind', 'hard_won_recall',
        'cardId', v_review.card_id,
        'lessonId', v_review.lesson_id,
        'prompt', v_review.prompt,
        'elapsedMs', v_review.elapsed_ms
      );
    end if;
  end if;

  if effortful_win is null then
    for v_book in
      select distinct b.id, b.title
      from public.reviews r
      join public.books b on b.id = r.book_id
      where r.session_id = p_session_id and r.user_id = caller
    loop
      exit when effortful_win is not null;
      if not exists (
        select 1 from public.cards c
        where c.book_id = v_book.id and c.user_id = caller
          and not exists (
            select 1 from public.card_states cs
            where cs.card_id = c.id and cs.user_id = caller and cs.reps > 0
          )
      ) then
        v_deck_hit := null;
        update public.books set deck_completed_at = now()
          where id = v_book.id and deck_completed_at is null
          returning true into v_deck_hit;
        if v_deck_hit then
          effortful_win := jsonb_build_object('kind', 'deck_complete', 'bookId', v_book.id, 'bookTitle', v_book.title);
        end if;
      end if;
    end loop;
  end if;


  return to_jsonb(stats) || jsonb_build_object('freeze_consumed', freeze_consumed, 'effortful_win', effortful_win);
end;
$_$;

CREATE OR REPLACE FUNCTION public.retry_book_ingestion(p_book_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_status public.book_status;
  v_file_path text;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'retry_book_ingestion: not for connector sessions' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select b.status, b.file_path into v_status, v_file_path
    from public.books b
   where b.id = p_book_id and b.user_id = v_uid
   for update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'failed' then
    return 'not_failed';
  end if;
  if v_file_path is null
     or not exists (select 1 from storage.objects o where o.bucket_id = 'books' and o.name = v_file_path) then
    return 'file_gone';
  end if;

  if exists (select 1 from public.reviews r where r.book_id = p_book_id and r.user_id = v_uid)
     or exists (select 1 from public.lesson_promotions p join public.lessons l on l.id = p.lesson_id where l.book_id = p_book_id and l.user_id = v_uid)
     or exists (select 1 from public.self_explanations s join public.lessons l on l.id = s.lesson_id where l.book_id = p_book_id and l.user_id = v_uid) then
    return 'has_history';
  end if;

  delete from public.lessons where book_id = p_book_id and user_id = v_uid;

  update public.agent_jobs
     set status = 'cancelled', completed_at = now()
   where user_id = v_uid and subject_type = 'book' and subject_id = p_book_id and kind = 'self_mastery.book_stage' and status in ('pending', 'claimed', 'applying');

  update public.ingestion_jobs
     set stage = 'queued',
         cursor_chunk_index = null,
         cursor_attempt = 0,
         skipped_positions = 0,
         consecutive_skipped_positions = 0,
         leased_until = null,
         waiting_on_agent_since = null,
         last_error = null
   where book_id = p_book_id and user_id = v_uid;
  if not found then
    insert into public.ingestion_jobs (book_id, user_id, stage) values (p_book_id, v_uid, 'queued');
  end if;

  update public.books
     set status = 'processing', stage = 'queued', progress_pct = 0, error_message = null, lesson_count = 0
   where id = p_book_id and user_id = v_uid;

  return 'retried';
end;
$$;

CREATE OR REPLACE FUNCTION public.unpark_ingestion_for_book(p_book_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'unpark_ingestion_for_book: not for connector sessions' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.ingestion_jobs
     set waiting_on_agent_since = null
   where book_id = p_book_id and user_id = v_uid and waiting_on_agent_since is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE OR REPLACE FUNCTION public.confirm_storage_deleted(p_storage_path text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  caller uuid := auth.uid();
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'confirm_storage_deleted: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'confirm_storage_deleted: no authenticated user';
  end if;

  delete from public.pending_storage_deletions
    where storage_path = p_storage_path and user_id = caller;
end;
$$;

CREATE OR REPLACE FUNCTION public.cancel_book_agent_work(p_book_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'cancel_book_agent_work: not for connector sessions' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.books where id = p_book_id and user_id = v_uid and status = 'processing') then
    return 0;
  end if;
  update public.agent_jobs
     set status = 'cancelled', completed_at = now()
   where user_id = v_uid and subject_type = 'book' and subject_id = p_book_id and kind = 'self_mastery.book_stage' and status in ('pending', 'claimed', 'applying');
  get diagnostics v_n = row_count;
  update public.ingestion_jobs
     set stage = 'failed', waiting_on_agent_since = null, leased_until = null, last_error = 'cancelled by the owner while waiting for the agent'
   where book_id = p_book_id and user_id = v_uid and stage not in ('done', 'failed');
  update public.books
     set status = 'failed', error_message = 'You cancelled your agent''s work on this book. Tap Try again to start it over.'
   where id = p_book_id and user_id = v_uid and status = 'processing';
  return v_n;
end;
$$;

CREATE OR REPLACE FUNCTION public.mark_feedback_note_seen(p_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'mark_feedback_note_seen: not for connector sessions' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.ai_feedback_notes set seen_at = now() where id = p_id and user_id = v_uid and seen_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE OR REPLACE FUNCTION public.reader_save_position(p_book_id uuid, p_word_index integer, p_wpm smallint, p_client_updated_at timestamp with time zone) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_word integer;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'reader_save_position: not for connector sessions' using errcode = '42501';
  end if;
  insert into public.reader_positions as rp (user_id, book_id, word_index, wpm, client_updated_at)
  values (auth.uid(), p_book_id, p_word_index, p_wpm, p_client_updated_at)
  on conflict (user_id, book_id) do update
    set word_index = excluded.word_index,
        wpm = excluded.wpm,
        client_updated_at = excluded.client_updated_at
    where excluded.client_updated_at > rp.client_updated_at
  returning rp.word_index into v_word;

  if v_word is null then
    select word_index into v_word from public.reader_positions where user_id = auth.uid() and book_id = p_book_id;
  end if;
  return v_word;
end;
$$;

CREATE OR REPLACE FUNCTION public.consume_key_check() returns jsonb
    language plpgsql security definer
    set search_path to 'public', 'pg_temp'
    as $$
declare
  v_uid uuid := auth.uid();
  v_max constant integer := 10;
  v_window constant interval := interval '10 minutes';
  v_used integer;
  v_oldest timestamptz;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'consume_key_check: not for connector sessions' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- one caller at a time, so two clicks at once cannot both slip under the limit
  perform pg_advisory_xact_lock(hashtextextended('key_check:' || v_uid::text, 0));

  delete from public.key_check_attempts where user_id = v_uid and attempted_at < now() - interval '1 day';

  select count(*), min(attempted_at) into v_used, v_oldest
    from public.key_check_attempts
   where user_id = v_uid and attempted_at > now() - v_window;

  if v_used >= v_max then
    return jsonb_build_object('allowed', false, 'retry_after_seconds',
                              greatest(1, ceil(extract(epoch from (v_oldest + v_window - now())))::integer));
  end if;

  insert into public.key_check_attempts (user_id) values (v_uid);
  return jsonb_build_object('allowed', true);
end;
$$;
