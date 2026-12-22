-- ============================================================================
-- Tests for 0001_ulm_schema.sql. Run on an EMPTY local database after applying
-- the schema, as the `postgres` role:
--   psql -v ON_ERROR_STOP=1 -f 0001_ulm_schema.test.sql
-- Any failed check raises an exception and stops the run. Test data is rolled
-- back / removed at the end. Do NOT run against a real project.
-- ============================================================================
\set ON_ERROR_STOP 1
\set A '''aaaaaaaa-0000-0000-0000-00000000000a'''
\set B '''bbbbbbbb-0000-0000-0000-00000000000b'''
\echo == 0. users
insert into auth.users (id, aud, role, email)
values (:A, 'authenticated', 'authenticated', 'a@test.invalid'),
       (:B, 'authenticated', 'authenticated', 'b@test.invalid'),
       ('cccccccc-0000-0000-0000-00000000000c', 'authenticated', 'authenticated', 'c@test.invalid');

-- helper: run a statement that MUST fail with a specific message pattern (LIKE) or sqlstate
create schema ulm_test;
grant usage on schema ulm_test to authenticated, anon, service_role;
create function ulm_test.expect_err(stmt text, expected text) returns void language plpgsql as $f$
declare failed boolean := false;
begin
  begin
    execute stmt;
  exception when others then
    failed := true;
    if not (sqlerrm like expected or sqlstate = expected) then
      raise exception 'wrong error for [%]: got "%" (%), wanted "%"', left(stmt, 120), sqlerrm, sqlstate, expected;
    end if;
  end;
  if not failed then raise exception 'expected an error for [%] (wanted "%") but it succeeded', left(stmt, 120), expected; end if;
end $f$;
grant execute on function ulm_test.expect_err(text, text) to authenticated, anon, service_role;
-- like expect_err, but the error message must be EXACTLY this text (used where the app matches the wording)
create function ulm_test.expect_msg(stmt text, exact text) returns void language plpgsql as $f$
declare failed boolean := false;
begin
  begin
    execute stmt;
  exception when others then
    failed := true;
    if sqlerrm is distinct from exact then
      raise exception 'wrong message for [%]: got "%", wanted exactly "%"', left(stmt, 100), sqlerrm, exact;
    end if;
  end;
  if not failed then raise exception 'expected an error for [%] but it succeeded', left(stmt, 100); end if;
end $f$;
grant execute on function ulm_test.expect_msg(text, text) to authenticated, anon, service_role;

\echo == 1. catalog checks
do $$
declare r record; n int;
begin
  -- every public table has RLS on and at least one policy
  -- (four server-only tables deliberately have NO policy: RLS then denies every client request; key_check_attempts comes from the second migration, 20261202000100_key_check_limit.sql)
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and (not c.relrowsecurity
              or (not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
                  and c.relname not in ('ingestion_driver_heartbeats', 'mcp_oauth_clients', 'mcp_rate_limit_buckets', 'key_check_attempts'))) loop
    raise exception 'table % lacks RLS or a policy', r.relname;
  end loop;
  -- every policy is limited to signed-in users
  for r in select tablename, policyname from pg_policies where schemaname = 'public' and roles <> '{authenticated}' loop
    raise exception 'policy % on % is not limited to authenticated', r.policyname, r.tablename;
  end loop;
  -- no table/function privileges for anon (own objects only)
  select count(*) into n from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon';
  if n > 0 then raise exception 'anon has % table grants', n; end if;
  for r in select p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
             and pg_get_userbyid(p.proowner) = current_user  -- (a function another role already had there is not ours to judge)
             and p.proname not like 'other\_app\_fn\_%'  -- test fixtures standing in for another app's functions (preexisting-objects.sql)
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute')) loop
    raise exception 'anon/public can execute %', r.proname;
  end loop;
  -- vault reader is service-role only
  if has_function_privilege('authenticated', 'public.get_vault_secrets(text[])', 'execute') then
    raise exception 'authenticated can execute get_vault_secrets';
  end if;
  if not has_function_privilege('service_role', 'public.get_vault_secrets(text[])', 'execute') then
    raise exception 'service_role cannot execute get_vault_secrets';
  end if;
  -- account purge is server-only: a signed-in person (or a stolen session) cannot delete the account by calling it directly, so the
  -- password check in front of the app's delete button cannot be bypassed
  if has_function_privilege('authenticated', 'public.purge_user_data(uuid, text[])', 'execute') then
    raise exception 'authenticated can execute purge_user_data';
  end if;
  if not has_function_privilege('service_role', 'public.purge_user_data(uuid, text[])', 'execute') then
    raise exception 'service_role cannot execute purge_user_data';
  end if;
  -- every SECURITY DEFINER function pins its search path (empty, pg_catalog, or ending in pg_temp)
  for r in select p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and p.prosecdef and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c
                             where c like 'search_path=%' and (c in ('search_path=""', 'search_path=pg_catalog') or c like '%, pg_temp')) loop
    raise exception 'SECURITY DEFINER function % does not pin search_path safely', r.proname;
  end loop;
  -- authenticated cannot TRUNCATE
  if exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'TRUNCATE') then
    raise exception 'authenticated has TRUNCATE';
  end if;
  -- every FK to another public table carries user_id first, on both sides, so no row can be tied to another person's row. The tables are found by SCHEMA:
  -- the text of a regclass has no "public." while public is on the search path, so an earlier form of this rule that compared text looked at nothing.
  -- The only keys excused are the ones named here, each exactly (table, columns, target); the count below fails if the rule stops finding them.
  n := 0;
  for r in
    select k.conname, k.shape,
           k.shape in (
             -- a membership is the person's own row, but the group is another person's: that is what a group is. No session writes it (join_group needs the code).
             'public.group_members(group_id) -> public.study_groups(id)',
             -- the person's own membership: user_id is in the key, second. With group_books_book_fkey (user_id, book_id) the book is theirs too.
             'public.group_books(group_id,user_id) -> public.group_members(group_id,user_id)',
             -- the AI connector's registered clients are the server's: that table belongs to no person and has no user_id
             'public.mcp_oauth_codes(client_id) -> public.mcp_oauth_clients(client_id)',
             'public.mcp_oauth_refresh_tokens(client_id) -> public.mcp_oauth_clients(client_id)'
           ) as excused
    from (
      select c.conname,
             format('%s.%s(%s) -> %s.%s(%s)', fn.nspname, f.relname, own.cols, tn.nspname, t.relname, other.cols) as shape,
             split_part(own.cols, ',', 1) as own_first, split_part(other.cols, ',', 1) as other_first
      from pg_constraint c
      join pg_class f on f.oid = c.conrelid join pg_namespace fn on fn.oid = f.relnamespace
      join pg_class t on t.oid = c.confrelid join pg_namespace tn on tn.oid = t.relnamespace
      cross join lateral (select string_agg(a.attname, ',' order by u.ord) as cols from unnest(c.conkey) with ordinality u(num, ord)
                          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.num) own
      cross join lateral (select string_agg(a.attname, ',' order by u.ord) as cols from unnest(c.confkey) with ordinality u(num, ord)
                          join pg_attribute a on a.attrelid = c.confrelid and a.attnum = u.num) other
      where c.contype = 'f' and tn.nspname = 'public'
    ) k
    where k.own_first <> 'user_id' or k.other_first <> 'user_id'
    order by k.shape
  loop
    if not r.excused then
      raise exception 'FK % does not carry user_id first on both sides: %', r.conname, r.shape;
    end if;
    n := n + 1;
  end loop;
  if n <> 4 then
    raise exception 'the foreign key rule found % of its 4 named exceptions: it is not looking, or a name is out of date', n;
  end if;
  -- every ON DELETE SET NULL names its column list (so user_id is never nulled)
  for r in select conname, conrelid::regclass as t from pg_constraint
           where contype = 'f' and confdeltype = 'n' and confdelsetcols is null loop
    raise exception 'FK % on % has an unqualified ON DELETE SET NULL', r.conname, r.t;
  end loop;
  -- no School / question / life-area leftovers
  for r in select table_name, column_name from information_schema.columns
           where table_schema = 'public' and column_name in ('class_id','question_id','area_id','subject_id_class') loop
    raise exception 'leftover column %.%', r.table_name, r.column_name;
  end loop;
  -- the private bucket exists and is private
  if not exists (select 1 from storage.buckets where id = 'books' and public = false) then
    raise exception 'books bucket missing or public';
  end if;
  -- the timer exists and mentions no hard-coded address
  select count(*) into n from cron.job where jobname = 'ulm-ingestion-driver-every-1min' and command not like '%http%://%';
  if n <> 1 then raise exception 'timer missing or hard-codes an address'; end if;
  raise notice 'catalog checks passed (% tables)', (select count(*) from pg_tables where schemaname = 'public');
end $$;

\echo == 2. user A builds a library
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
insert into public.profiles (user_id, display_name, onboarding_completed) values (auth.uid(), 'A', true);
insert into public.books (id, title, status) values ('a1000000-0000-0000-0000-000000000001', 'Book A', 'ready');
insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'S1');
insert into public.source_chunks (id, book_id, section_id, text) values ('a3000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'chunk text');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001', 'L1', 'quote');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('a5000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'free_recall', 'Q?', 'A.');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('a5000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'cloze', 'Q2?', 'A2.');
insert into public.card_states (card_id) values ('a5000000-0000-0000-0000-000000000001');
insert into public.card_states (card_id) values ('a5000000-0000-0000-0000-000000000002');
do $$
begin
  if (select user_id from public.books) <> auth.uid() then raise exception 'books.user_id not set from caller'; end if;
  if (select count(*) from public.sources) <> 1 then raise exception 'book source row not created'; end if;
  if (select book_id from public.card_states limit 1) is null then raise exception 'card_states.book_id not derived'; end if;
end $$;
commit;

\echo == 2b. a stored file's path must sit inside its owner's folder (books.file_path, pending_storage_deletions.storage_path)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare
  bad text[] := array[
    'bbbbbbbb-0000-0000-0000-00000000000b/book.pdf',                 -- another user's folder
    '../bbbbbbbb-0000-0000-0000-00000000000b/book.pdf',              -- climbs out
    'aaaaaaaa-0000-0000-0000-00000000000a/../bbbbbbbb-0000-0000-0000-00000000000b/book.pdf',  -- starts in A's folder, then climbs into B's
    'aaaaaaaa-0000-0000-0000-00000000000a/a..b.pdf',                 -- two dots anywhere are refused
    'book.pdf',                                                -- no folder at all
    '/aaaaaaaa-0000-0000-0000-00000000000a/book.pdf',                -- leading slash
    'aaaaaaaa-0000-0000-0000-00000000000abook.pdf',                  -- A's id without the slash
    'cccccccc-0000-0000-0000-00000000000c/book.pdf'];
  p text;
begin
  foreach p in array bad loop
    perform ulm_test.expect_msg(format('insert into public.books (title, file_path) values (%L, %L)', 'bad', p), 'new row for relation "books" violates check constraint "books_file_path_own_folder"');
    perform ulm_test.expect_msg(format('update public.books set file_path = %L where id = %L', p, 'a1000000-0000-0000-0000-000000000001'), 'new row for relation "books" violates check constraint "books_file_path_own_folder"');
  end loop;
  -- a normal path still works, on insert and on update, and a book with no file is fine
  insert into public.books (id, title, file_path) values ('a1000000-0000-0000-0000-0000000000f1', 'ok', 'aaaaaaaa-0000-0000-0000-00000000000a/ok.pdf');
  update public.books set file_path = 'aaaaaaaa-0000-0000-0000-00000000000a/folder/nested.epub' where id = 'a1000000-0000-0000-0000-000000000001';
  update public.books set file_path = null where id = 'a1000000-0000-0000-0000-000000000001';
  if (select file_path from public.books where id = 'a1000000-0000-0000-0000-0000000000f1') <> 'aaaaaaaa-0000-0000-0000-00000000000a/ok.pdf' then raise exception 'normal path not stored'; end if;
end $$;
rollback;
-- the clean-up list refuses the same paths, even for a privileged writer (as postgres, RLS does not apply)
do $$
declare
  bad text[] := array['bbbbbbbb-0000-0000-0000-00000000000b/book.pdf', '../bbbbbbbb-0000-0000-0000-00000000000b/book.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/../bbbbbbbb-0000-0000-0000-00000000000b/book.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/a..b.pdf', 'book.pdf', '/aaaaaaaa-0000-0000-0000-00000000000a/book.pdf', 'aaaaaaaa-0000-0000-0000-00000000000abook.pdf'];
  p text;
begin
  foreach p in array bad loop
    perform ulm_test.expect_msg(format('insert into public.pending_storage_deletions (storage_path, user_id) values (%L, %L)', p, 'aaaaaaaa-0000-0000-0000-00000000000a'), 'new row for relation "pending_storage_deletions" violates check constraint "pending_storage_deletions_path_own_folder"');
  end loop;
  -- a row can't name one user and a folder of another
  perform ulm_test.expect_msg($q$insert into public.pending_storage_deletions (storage_path, user_id) values ('bbbbbbbb-0000-0000-0000-00000000000b/x.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a')$q$, 'new row for relation "pending_storage_deletions" violates check constraint "pending_storage_deletions_path_own_folder"');
  insert into public.pending_storage_deletions (storage_path, user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a/fine.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a');
  delete from public.pending_storage_deletions where storage_path = 'aaaaaaaa-0000-0000-0000-00000000000a/fine.pdf';
end $$;

\echo == 3. study session, queue, review, completion (A)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare s public.study_sessions; q record; n bigint; rv public.reviews; st jsonb; res jsonb;
begin
  s := public.start_session(current_date);
  if s.user_id <> auth.uid() or s.local_date <> current_date then raise exception 'start_session wrong row'; end if;
  if (public.start_session(current_date)).id <> s.id then raise exception 'start_session not idempotent'; end if;
  select count(*) into n from public.get_session_queue(10, 10);
  if n <> 2 then raise exception 'queue should have 2 new cards, has %', n; end if;
  select * into q from public.get_session_queue(10, 10) order by queue_position limit 1;
  if q.card_id is null or q.book_id is null then raise exception 'queue row missing ids'; end if;
  st := jsonb_build_object('reps', 1, 'stability', 2.5, 'difficulty', 5, 'due_at', now() + interval '1 day', 'state', 'learning', 'learning_steps', 1);
  rv := public.submit_review(q.card_id, s.id, 3::smallint, 1200, null, null, null, st);
  if rv.user_id <> auth.uid() or rv.session_id <> s.id then raise exception 'review wrong owner/session'; end if;
  if (select cards_reviewed from public.study_sessions where id = s.id) <> 1 then raise exception 'cards_reviewed not incremented'; end if;
  if (select total_reviews from public.user_stats where user_id = auth.uid()) <> 1 then raise exception 'user_stats.total_reviews'; end if;
  -- load-bearing wording: the app (offline-queue.ts) matches these strings, so each submit_review error is
  -- checked against its EXACT full text. (The 11th, 'no user_settings row for caller', cannot be reached: the
  -- function inserts that row just before reading it and desired_retention is NOT NULL.)
  perform set_config('TimeZone', 'UTC', true);
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 5::smallint, 1, null, null, null, '{}'::jsonb)$q$, q.card_id, s.id),
    'submit_review: rating must be 1..4');
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 2, 'stability', 1, 'due_at', now() + interval '1 day', 'state', 'review'))$q$, q.card_id, s.id),
    'submit_review: learning_steps is required in p_next_state');
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 5, 'stability', 1, 'due_at', now() + interval '1 day', 'state', 'review', 'learning_steps', 0))$q$, q.card_id, s.id),
    'submit_review: reps must increase by exactly 1 (was 1, proposed 5)');
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 2, 'stability', 0, 'due_at', now() + interval '1 day', 'state', 'review', 'learning_steps', 0))$q$, q.card_id, s.id),
    'submit_review: stability must be > 0 (proposed 0)');
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 2, 'stability', 1, 'due_at', '2020-01-01T00:00:00Z', 'state', 'review', 'learning_steps', 0))$q$, q.card_id, s.id),
    'submit_review: due_at must be in the future (proposed 2020-01-01 00:00:00+00)');
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 2, 'stability', 1, 'due_at', now() + interval '1 day', 'learning_steps', 0))$q$, q.card_id, s.id),
    'submit_review: state is required');
  -- a card that is still 'new' cannot jump to 'relearning'
  perform ulm_test.expect_msg(format($q$select public.submit_review(%L, %L, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 1, 'stability', 1, 'due_at', now() + interval '1 day', 'state', 'relearning', 'learning_steps', 0))$q$,
      (select card_id from public.card_states where state = 'new' limit 1), s.id),
    'submit_review: illegal transition new -> relearning');
  -- append-only reviews: a user's UPDATE/DELETE touches nothing (no policy allows it)
  update public.reviews set rating = 1; get diagnostics n = row_count;
  if n <> 0 then raise exception 'user updated % review rows', n; end if;
  delete from public.reviews; get diagnostics n = row_count;
  if n <> 0 then raise exception 'user deleted % review rows', n; end if;
  if (select rating from public.reviews) <> 3 then raise exception 'review changed'; end if;
  res := public.complete_session(s.id);
  if (res->>'current_streak')::int <> 1 or (res->>'total_sessions')::int <> 1 then raise exception 'complete_session stats: %', res; end if;
  if (public.complete_session(s.id) ->> 'total_sessions')::int <> 1 then raise exception 'complete_session not idempotent'; end if;
end $$;
commit;

\echo == 3b. even a privileged writer cannot rewrite the review log (trigger)
do $$
begin
  begin update public.reviews set rating = 1; raise exception 'no error';
  exception when others then if sqlerrm not like '%append-only%' then raise exception 'reviews update not blocked by trigger: %', sqlerrm; end if; end;
  begin delete from public.reviews; raise exception 'no error';
  exception when others then if sqlerrm not like '%append-only%' then raise exception 'reviews delete not blocked by trigger: %', sqlerrm; end if; end;
end $$;

select set_config('ulm.sess_a', (select id::text from public.study_sessions where user_id = :A), false);

\echo == 4. promotions, verdicts (A)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('a6000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'Do the thing');
do $$
declare n bigint;
begin
  insert into public.lesson_verdicts (promotion_id, verdict) values ('a6000000-0000-0000-0000-000000000001', 'adopted');
  -- adoption pauses the lesson's cards (suspended_at set)
  if exists (select 1 from public.cards where lesson_id = 'a4000000-0000-0000-0000-000000000001' and suspended_at is null) then
    raise exception 'cards not suspended after adoption';
  end if;
  -- a card added after adoption starts suspended too
  insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('a5000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'why', 'Q3?', 'A3.');
  if (select suspended_at from public.cards where id = 'a5000000-0000-0000-0000-000000000003') is null then raise exception 'new card not suspended'; end if;
  -- suspended cards leave the queue
  insert into public.card_states (card_id) values ('a5000000-0000-0000-0000-000000000003');
  if (select count(*) from public.get_session_queue(10, 10)) <> 0 then raise exception 'suspended cards still queued'; end if;
  -- verdict log is append-only: either RLS hides the row from UPDATE/DELETE or the trigger refuses it
  begin
    update public.lesson_verdicts set verdict = 'abandoned'; get diagnostics n = row_count;
    if n <> 0 then raise exception 'user updated % verdict rows', n; end if;
  exception when others then if sqlerrm not like '%append-only%' then raise; end if; end;
  begin
    delete from public.lesson_verdicts; get diagnostics n = row_count;
    if n <> 0 then raise exception 'user deleted % verdict rows', n; end if;
  exception when others then if sqlerrm not like '%append-only%' then raise; end if; end;
  if (select verdict from public.lesson_verdicts) <> 'adopted' then raise exception 'verdict changed'; end if;
end $$;
commit;

\echo == 4b. even a privileged writer cannot rewrite the verdict log (trigger)
do $$
begin
  perform ulm_test.expect_err($q$update public.lesson_verdicts set verdict = 'abandoned'$q$, '%append-only%');
  perform ulm_test.expect_err($q$delete from public.lesson_verdicts$q$, '%append-only%');
end $$;

\echo == 5. reader, jobs, keys, tokens, notifications (A)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  perform public.reader_save_position('a1000000-0000-0000-0000-000000000001', 120, null, now());
  insert into public.reader_highlights (book_id, start_word, end_word, text) values ('a1000000-0000-0000-0000-000000000001', 1, 5, 'hello world');
  insert into public.reader_sessions (book_id, local_date, started_at, ended_at, words_read, mode) values ('a1000000-0000-0000-0000-000000000001', current_date, now() - interval '5 min', now(), 300, 'rsvp');
  insert into public.user_api_keys (user_id, provider, encrypted_key, key_last4) values (auth.uid(), 'openai', 'ciphertext', 'abcd');
  insert into public.user_ai_preferences (user_id) values (auth.uid());
  insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('https://push.invalid/a', 'p', 'k');
  insert into public.self_explanations (user_id, lesson_id, prompt) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', 'explain it');
  insert into public.lessons (id, book_id, title, provenance_quote) values ('a4000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-000000000001', 'L2', 'q');
  insert into public.concept_matches (user_id, lesson_a, lesson_b, same, decided_by) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-0000000000e1', true, 'ai');
  perform ulm_test.expect_err($q$insert into public.concept_matches (user_id, lesson_a, lesson_b, same, decided_by) values (auth.uid(), 'a4000000-0000-0000-0000-0000000000e1', 'a4000000-0000-0000-0000-000000000001', true, 'ai')$q$, '23514'); -- the pair the other way round
  insert into public.user_context (user_id, role) values (auth.uid(), 'owner');
  insert into public.lesson_examples (user_id, lesson_id, example) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', 'for example');
  insert into public.lesson_stories (user_id, lesson_id, title, story) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', 'A story', 'Once.');
  -- memory palaces (20261205000100): one of each row, so the two-person and account checks below cover all five tables
  insert into public.routes (id, user_id, name) values ('a9100000-0000-0000-0000-000000000001', auth.uid(), 'Kitchen');
  insert into public.route_places (id, user_id, route_id, position, name) values ('a9200000-0000-0000-0000-000000000001', auth.uid(), 'a9100000-0000-0000-0000-000000000001', 1, 'Fridge');
  insert into public.palaces (id, user_id, route_id, title, source, book_id) values ('a9300000-0000-0000-0000-000000000001', auth.uid(), 'a9100000-0000-0000-0000-000000000001', 'A palace', 'book', 'a1000000-0000-0000-0000-000000000001');
  insert into public.palace_spots (user_id, palace_id, route_id, place_id, lesson_id, item) values (auth.uid(), 'a9300000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001', 'a9200000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'An idea');
  insert into public.palace_walks (user_id, palace_id, mode, total) values (auth.uid(), 'a9300000-0000-0000-0000-000000000001', 'learn', 1);
  perform ulm_test.expect_err($q$insert into public.palace_walks (user_id, palace_id, mode, total) values (auth.uid(), 'a9300000-0000-0000-0000-000000000001', 'recall', 1)$q$, '23514'); -- a recall walk without its count
  insert into public.lesson_angles (user_id, lesson_id, kind, content) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', 'analogy', '{"text":"Like."}');
  perform ulm_test.expect_err($q$insert into public.lesson_angles (user_id, lesson_id, kind, content) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', 'poem', '{}')$q$, '23514'); -- any kind was accepted
  insert into public.podcast_episodes (user_id, lesson_id, lesson_ids, title, script) values (auth.uid(), 'a4000000-0000-0000-0000-000000000001', array['a4000000-0000-0000-0000-000000000001']::uuid[], 'A part', 'A: Once.');
  perform ulm_test.expect_err($q$insert into public.ai_feedback_notes (user_id, kind, card_id, attempt_text, feedback_text) values (auth.uid(), 'answer_feedback', 'a5000000-0000-0000-0000-000000000001', 'my answer', 'good')$q$, '42501'); -- user wrote an ai_feedback_note directly
  insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values (auth.uid(), repeat('a', 64), 'wxyz', array['read']);
  perform public.enqueue_agent_job('self_mastery.answer_feedback', 'card', 'a5000000-0000-0000-0000-000000000001', '{"x":1}'::jsonb, 5);
  perform ulm_test.expect_err($q$select public.enqueue_agent_job('school.question_draft', null, null, '{}'::jsonb, 1)$q$, '23514'); -- school job kind accepted
  perform ulm_test.expect_err($q$select public.enqueue_agent_job('self_mastery.answer_feedback', 'class', 'a5000000-0000-0000-0000-000000000001', '{}'::jsonb, 1)$q$, 'subject not found'); -- class subject accepted
  perform ulm_test.expect_err($q$insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values (auth.uid(), repeat('b', 64), 'wxyz', array['kill_list'])$q$, '23514'); -- kill_list scope accepted
  -- users cannot write the audit log or server-only tables
  perform ulm_test.expect_err($q$insert into public.mcp_audit_log (user_id, tool_name, args, outcome, operation) values (auth.uid(), 'read', '{}', 'ok', 'x.y.z')$q$, '42501'); -- user could write mcp_audit_log
  perform ulm_test.expect_err($q$select public.get_vault_secrets(array['app_url'])$q$, '42501'); -- user could call get_vault_secrets
end $$;
commit;
-- server-side rows for A (as postgres, bypasses RLS)
insert into public.mcp_oauth_clients (client_id, redirect_uris) values ('c1', array['https://x.invalid/cb']);
insert into public.book_tests (id, user_id, book_id) values ('ab000000-0000-0000-0000-000000000001', :A, 'a1000000-0000-0000-0000-000000000001');
insert into public.book_test_questions (user_id, test_id, card_id, lesson_id, position) values (:A, 'ab000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 1);
insert into public.book_recalls (user_id, id, book_id, written) values (:A, 'ac000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'from memory');
insert into public.book_recall_ideas (user_id, recall_id, lesson_id, mark) values (:A, 'ac000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'missed');
insert into public.book_rankings (user_id, book_id, ranked_at, ideas) values (:A, 'a1000000-0000-0000-0000-000000000001', now(), 1);
insert into public.lesson_importance (user_id, book_id, lesson_id, tier, reason) values (:A, 'a1000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'core', 'the rest hangs on it');
insert into public.book_goals (user_id, book_id, goal) values (:A, 'a1000000-0000-0000-0000-000000000001', 'Charisma');
insert into public.book_notes (user_id, book_id, body, waiting) values (:A, 'a1000000-0000-0000-0000-000000000001', 'Small steps', '');
insert into public.study_groups (id, owner_id, name, code) values ('ad000000-0000-0000-0000-000000000001', :A, 'Readers', 'AAAAAAAAAAAAAAAAAAAA');
insert into public.group_members (group_id, user_id, shown_name) values ('ad000000-0000-0000-0000-000000000001', :A, 'A');
insert into public.group_books (group_id, user_id, book_id, title, ideas) values ('ad000000-0000-0000-0000-000000000001', :A, 'a1000000-0000-0000-0000-000000000001', 'Book A', '[]');
insert into public.group_join_tries (user_id) values (:A);
insert into public.book_prerequisites (user_id, book_id, found_at) values (:A, 'a1000000-0000-0000-0000-000000000001', now());
insert into public.lesson_prerequisites (user_id, book_id, lesson_id, needs_id) values (:A, 'a1000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-0000000000e1');
insert into public.concept_comparisons (user_id, anchor_id, stance, compared_at) values (:A, 'a4000000-0000-0000-0000-000000000001', 'agree', now());
insert into public.comparison_reasons (user_id, anchor_id, lesson_id, reason) values (:A, 'a4000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'why');
insert into public.ingestion_jobs (book_id, user_id) values ('a1000000-0000-0000-0000-000000000001', :A);
insert into public.ingestion_job_stage_attempts (job_id, user_id, stage) select id, user_id, 'queued' from public.ingestion_jobs where user_id = :A;
insert into public.mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, scopes, expires_at)
  values (repeat('c', 64), 'c1', :A, 'https://x.invalid/cb', 'challenge', 'S256', array['read'], now() + interval '5 minutes');
insert into public.mcp_oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id)
  select repeat('d', 64), id, 'c1', user_id from public.mcp_access_tokens where user_id = :A limit 1;
insert into public.pending_storage_deletions (storage_path, user_id) values (:A || '/old.pdf', :A);
insert into public.ai_usage_log (user_id, feature, model, key_source, prompt_hash, succeeded) values (:A, 'f', 'm', 'user', 'h', true);
insert into public.mcp_audit_log (user_id, tool_name, args, outcome, operation) values (:A, 'read', '{}', 'ok', 'x.y.z');
insert into public.ai_feedback_notes (user_id, kind, card_id, attempt_text, feedback_text) values (:A, 'answer_feedback', 'a5000000-0000-0000-0000-000000000001', 'my answer', 'good');
insert into public.due_card_notification_log (user_id, sent_date) values (:A, current_date);
insert into public.book_ready_notification_log (user_id, book_id) values (:A, 'a1000000-0000-0000-0000-000000000001');
insert into public.ulm_weekly_recaps (user_id, week_start, overall_retention_pct, trend) values (:A, current_date, 80, 'flat');
insert into public.fsrs_user_parameters (user_id, weights, trained_at, review_count_at_train) values (:A, array[1.0,2.0], now(), 10);
insert into storage.buckets (id, name) values ('tmp-ignore','tmp-ignore') on conflict do nothing;
insert into storage.objects (bucket_id, name) values ('books', :A || '/book.pdf'), ('books', :B || '/book.pdf');

-- the table's own constraints (not just the functions) refuse School kinds and subjects, even for a privileged writer
do $$
begin
  perform ulm_test.expect_err($q$insert into public.agent_jobs (user_id, kind, subject_type, input, input_chars) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'self_mastery.answer_feedback', 'class', '{}', 1)$q$, '23514');
  perform ulm_test.expect_err($q$insert into public.agent_jobs (user_id, kind, input, input_chars) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'school.question_draft', '{}', 1)$q$, '23514');
end $$;

\echo == 5b. agent jobs, reader position, ingestion claim, timer
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare j uuid; c record; n int;
begin
  j := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'a4000000-0000-0000-0000-000000000001', '{"attempt":"x"}'::jsonb, 1);
  select * into c from public.claim_agent_jobs('self_mastery.teach_back_grade', 5, j, null) limit 1;
  if c.id is distinct from j then raise exception 'A could not claim own job'; end if;
  if public.complete_agent_job(j, '{"ok":true}'::jsonb) <> 0 then raise exception 'job completed without going through the applying step'; end if;
  if public.begin_agent_job_submit(j, null) is null then raise exception 'begin_agent_job_submit'; end if;
  if public.complete_agent_job(j, '{"ok":true}'::jsonb) <> 1 then raise exception 'complete_agent_job'; end if;
  perform public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'a4000000-0000-0000-0000-000000000001', '{"attempt":"y"}'::jsonb, 1); -- left pending for the isolation check
  -- book steps cannot be queued by users
  perform ulm_test.expect_err($q$select public.enqueue_agent_job('self_mastery.book_stage', 'book', 'a1000000-0000-0000-0000-000000000001', '{}'::jsonb, 1)$q$, '%book steps are queued by the ingestion pipeline%'); -- user queued a book stage
  -- reader position: a stale write loses
  perform public.reader_save_position('a1000000-0000-0000-0000-000000000001', 500, null, now());
  perform public.reader_save_position('a1000000-0000-0000-0000-000000000001', 50, null, now() - interval '1 hour');
  if (select word_index from public.reader_positions where book_id = 'a1000000-0000-0000-0000-000000000001') <> 500 then raise exception 'stale reader position overwrote a newer one'; end if;
  -- users cannot run the ingestion worker's functions
  begin perform public.claim_ingestion_job(); raise exception 'no error';
  exception when insufficient_privilege then null; end;
  begin perform public.sweep_agent_jobs(); raise exception 'no error';
  exception when insufficient_privilege then null; end;
  begin perform public.mcp_rate_limit_consume(array['k'], array[1], 60); raise exception 'no error';
  exception when insufficient_privilege then null; end;
end $$;
commit;
-- the worker (service role) can claim A's queued ingestion job
begin;
set local role service_role;
do $$
declare j public.ingestion_jobs;
begin
  j := public.claim_ingestion_job();
  if j.id is null or j.user_id <> 'aaaaaaaa-0000-0000-0000-00000000000a' then raise exception 'service role could not claim the queued job'; end if;
  if public.sweep_agent_jobs() < 0 then raise exception 'sweep'; end if;
  perform ulm_test.expect_msg($q$select public.submit_review('a5000000-0000-0000-0000-000000000002', null, 3::smallint, 1, null, null, null, '{}'::jsonb)$q$, 'submit_review: no authenticated user');
  if public.book_is_deleted('a1000000-0000-0000-0000-000000000001') is null then raise exception 'server (no caller) cannot ask book_is_deleted'; end if;
end $$;
commit;
-- the timer does nothing until the vault is configured, and posts once it is
do $$
declare c text; before_n bigint; after_n bigint;
begin
  select command into c from cron.job where jobname = 'ulm-ingestion-driver-every-1min';
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into before_n;
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <> before_n then raise exception 'timer posted with no secrets configured'; end if;
  perform vault.create_secret('http://127.0.0.1:1', 'app_url');
  perform vault.create_secret('test-only-secret', 'self_mastery_ingestion_secret');
  update public.ingestion_jobs set stage = 'queued', cursor_attempt = 0, max_attempts = 3 where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <= before_n then raise exception 'timer did not post with secrets set and a job open'; end if;
  delete from vault.secrets where name in ('app_url', 'self_mastery_ingestion_secret');
end $$;

\echo == 5d. jobs, ingestion worker, rate limits, OAuth refresh, privileged helpers (user C)
-- C's library, built as C
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-00000000000c","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', true);
insert into public.books (id, title, status, file_path) values ('c1000000-0000-0000-0000-000000000001', 'C failed book', 'failed', 'cccccccc-0000-0000-0000-00000000000c/retry.pdf');
insert into public.books (id, title, status) values ('c1000000-0000-0000-0000-000000000002', 'C ready book', 'ready');
insert into public.lessons (id, book_id, title, provenance_quote) values ('c4000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'CL', 'quote');
commit;
insert into storage.objects (bucket_id, name) values ('books', 'cccccccc-0000-0000-0000-00000000000c/retry.pdf');

-- retry / unpark / cancel (C), isolation (B)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
do $$
begin
  if public.retry_book_ingestion('c1000000-0000-0000-0000-000000000001') <> 'not_found' then raise exception 'B retried C book'; end if;
  if public.unpark_ingestion_for_book('c1000000-0000-0000-0000-000000000001') <> 0 then raise exception 'B unparked C book'; end if;
  if public.cancel_book_agent_work('c1000000-0000-0000-0000-000000000001') <> 0 then raise exception 'B cancelled C work'; end if;
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-00000000000c","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', true);
do $$
declare s text;
begin
  s := public.retry_book_ingestion('c1000000-0000-0000-0000-000000000001');
  if s <> 'retried' then raise exception 'retry_book_ingestion gave %', s; end if;
  if (select status from public.books where id = 'c1000000-0000-0000-0000-000000000001') <> 'processing' then raise exception 'book not processing after retry'; end if;
  if (select count(*) from public.ingestion_jobs where book_id = 'c1000000-0000-0000-0000-000000000001' and stage = 'queued') <> 1 then raise exception 'retry did not queue one job'; end if;
  if public.retry_book_ingestion('c1000000-0000-0000-0000-000000000001') <> 'not_failed' then raise exception 'second retry should say not_failed'; end if;
end $$;
commit;
-- worker functions (service role): enqueue book steps, advance, park, skip
begin;
set local role service_role;
do $$
declare j uuid; r public.ingestion_jobs;
begin
  perform ulm_test.expect_err($q$select public.enqueue_book_stage_jobs('cccccccc-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', 'queued', '[]'::jsonb)$q$, '%not a model stage%');
  perform ulm_test.expect_err($q$select public.enqueue_book_stage_jobs('bbbbbbbb-0000-0000-0000-00000000000b', 'c1000000-0000-0000-0000-000000000001', 'extracting_lessons', '[]'::jsonb)$q$, '%book not found%');
  if public.enqueue_book_stage_jobs('cccccccc-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', 'extracting_lessons',
       '[{"unit_id":"u1","input":{"text":"hello"}}]'::jsonb) <> 1 then raise exception 'enqueue_book_stage_jobs did not queue the unit'; end if;
  if public.enqueue_book_stage_jobs('cccccccc-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', 'extracting_lessons',
       '[{"unit_id":"u1","input":{"text":"hello"}}]'::jsonb) <> 0 then raise exception 'same unit queued twice'; end if;
  select id into j from public.ingestion_jobs where book_id = 'c1000000-0000-0000-0000-000000000001';
  update public.ingestion_jobs set stage = 'extracting_lessons', cursor_chunk_index = 0, cursor_attempt = 1 where id = j;
  perform ulm_test.expect_err(format($q$select public.advance_ingestion_cursor(%L, 'extracting_lessons', 0, 1, 'verifying_grounding', 0)$q$, j), '%no successful attempt recorded%');
  insert into public.ingestion_job_stage_attempts (job_id, user_id, stage, chunk_index, attempt, finished_at, succeeded) values (j, 'cccccccc-0000-0000-0000-00000000000c', 'extracting_lessons', 0, 1, now(), true);
  r := public.advance_ingestion_cursor(j, 'extracting_lessons', 0, 1, 'verifying_grounding', 0);
  if r.stage <> 'verifying_grounding' or r.cursor_attempt <> 0 then raise exception 'advance_ingestion_cursor did not advance'; end if;
  -- park: waits for the agent, gives the attempt back
  update public.ingestion_jobs set cursor_attempt = 1 where id = j;
  r := public.park_ingestion_job(j, 'verifying_grounding', 0, 1);
  if r.waiting_on_agent_since is null or r.cursor_attempt <> 0 then raise exception 'park_ingestion_job did not park'; end if;
  -- skip: only at an exhausted position
  perform ulm_test.expect_err(format($q$select public.skip_ingestion_cursor_position(%L, 'verifying_grounding', 0, 0, 'generating_cards', 0, 'x')$q$, j), '%refusing to skip a position that has not exhausted%');
  update public.ingestion_jobs set cursor_attempt = max_attempts where id = j;
  r := public.skip_ingestion_cursor_position(j, 'verifying_grounding', 0, 3, 'generating_cards', 0, 'gave up on this passage');
  if r.stage <> 'generating_cards' or r.skipped_positions <> 1 or r.last_error <> 'gave up on this passage' then raise exception 'skip_ingestion_cursor_position did not skip'; end if;
end $$;
commit;
-- unpark and cancel work (C), after the worker parked the job
update public.ingestion_jobs set waiting_on_agent_since = now() where book_id = 'c1000000-0000-0000-0000-000000000001';
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-00000000000c","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', true);
do $$
begin
  if public.unpark_ingestion_for_book('c1000000-0000-0000-0000-000000000001') <> 1 then raise exception 'unpark_ingestion_for_book'; end if;
  if public.cancel_book_agent_work('c1000000-0000-0000-0000-000000000001') <> 1 then raise exception 'cancel_book_agent_work should cancel the one queued step'; end if;
  if (select status from public.books where id = 'c1000000-0000-0000-0000-000000000001') <> 'failed' then raise exception 'book not failed after cancel'; end if;
  if exists (select 1 from public.agent_jobs where subject_id = 'c1000000-0000-0000-0000-000000000001' and status in ('pending','claimed','applying')) then raise exception 'step still live after cancel'; end if;
end $$;
commit;

-- agent job lifecycle (C): feedback note, consume, fail, reject, cancel
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-00000000000c","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', true);
do $$
declare j uuid; c record; note uuid;
begin
  j := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', '{"explanation":"my words"}'::jsonb, 8);
  select * into c from public.claim_agent_jobs('self_mastery.teach_back_grade', 1, j, null);
  if public.apply_agent_feedback_note(j, 'good', 4, null) <> 0 then raise exception 'feedback applied to a job that is not applying'; end if;
  perform public.begin_agent_job_submit(j, null);
  if public.apply_agent_feedback_note(j, 'well explained', 4, '["why?"]'::jsonb) <> 1 then raise exception 'apply_agent_feedback_note'; end if;
  select id into note from public.ai_feedback_notes where agent_job_id = j;
  if note is null then raise exception 'feedback note not stored'; end if;
  perform set_config('ulm.note_c', note::text, false);
  if public.complete_agent_job(j, '{"ok":true}'::jsonb) <> 1 then raise exception 'complete'; end if;
  if public.consume_agent_job(j) <> 1 then raise exception 'consume_agent_job'; end if;
  if public.consume_agent_job(j) <> 0 then raise exception 'consumed twice'; end if;
  if public.mark_feedback_note_seen(note) <> 1 then raise exception 'mark_feedback_note_seen'; end if;
  if public.mark_feedback_note_seen(note) <> 0 then raise exception 'marked seen twice'; end if;
  -- fail
  j := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', '{"explanation":"b"}'::jsonb, 1);
  perform public.claim_agent_jobs('self_mastery.teach_back_grade', 1, j, null);
  if public.fail_agent_job(j, 'cannot grade this', null) <> 1 then raise exception 'fail_agent_job'; end if;
  if (select status || '/' || error from public.agent_jobs where id = j) <> 'failed/cannot grade this' then raise exception 'fail_agent_job state'; end if;
  -- reject a submission: goes back to claimed (attempts < 3)
  j := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', '{"explanation":"c"}'::jsonb, 1);
  perform public.claim_agent_jobs('self_mastery.teach_back_grade', 1, j, null);
  perform public.begin_agent_job_submit(j, null);
  if public.reject_agent_job_submit(j, 'bad shape') <> 1 then raise exception 'reject_agent_job_submit'; end if;
  if (select status from public.agent_jobs where id = j) <> 'claimed' then raise exception 'rejected job should be claimed again'; end if;
  -- cancel a waiting job
  j := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', '{"explanation":"d"}'::jsonb, 1);
  if public.cancel_agent_job(j) <> 1 then raise exception 'cancel_agent_job'; end if;
  if public.cancel_agent_job(j) <> 0 then raise exception 'cancelled twice'; end if;
end $$;
commit;
-- B cannot touch C's job results
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
do $$
begin
  if public.mark_feedback_note_seen(current_setting('ulm.note_c')::uuid) <> 0 then raise exception 'B marked C note'; end if;
  if (select count(*) from public.ai_feedback_notes) <> 0 then raise exception 'B reads C notes'; end if;
end $$;
commit;

-- storage clean-up queue: confirm_storage_deleted only removes the caller's own entry
insert into public.pending_storage_deletions (storage_path, user_id) values ('cccccccc-0000-0000-0000-00000000000c/gone.pdf', 'cccccccc-0000-0000-0000-00000000000c');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
select public.confirm_storage_deleted('cccccccc-0000-0000-0000-00000000000c/gone.pdf');
commit;
do $$ begin if not exists (select 1 from public.pending_storage_deletions where storage_path like '%/gone.pdf') then raise exception 'B removed the clean-up entry of C'; end if; end $$;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-00000000000c","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', true);
select public.confirm_storage_deleted('cccccccc-0000-0000-0000-00000000000c/gone.pdf');
commit;
do $$ begin if exists (select 1 from public.pending_storage_deletions where storage_path like '%/gone.pdf') then raise exception 'confirm_storage_deleted did not remove the entry'; end if; end $$;

-- vault helpers and the kick (service role); secrets are test-only and removed again
do $$ begin perform vault.create_secret('http://127.0.0.1:1', 'app_url'); perform vault.create_secret('kick-test-secret', 'self_mastery_ingestion_secret'); perform vault.create_secret('vault-probe-value', 'ulm_test_probe'); end $$;
begin;
set local role service_role;
do $$
declare t timestamptz;
begin
  if (select decrypted_secret from public.get_vault_secrets(array['ulm_test_probe'])) <> 'vault-probe-value' then raise exception 'get_vault_secrets'; end if;
  if public.kick_ingestion_driver(0) then raise exception 'kick accepted hop 0'; end if;
  if public.kick_ingestion_driver(31) then raise exception 'kick accepted hop 31'; end if;
  if not public.kick_ingestion_driver(1) then raise exception 'kick did not send with secrets set'; end if;
  if public.kick_ingestion_driver(2) then raise exception 'kick not rate limited (20 s guard)'; end if;
end $$;
commit;
delete from vault.secrets where name in ('app_url', 'self_mastery_ingestion_secret', 'ulm_test_probe');
-- with no secrets, kick sends nothing
update public.ingestion_driver_heartbeats set last_kicked_at = null;
begin;
set local role service_role;
do $$ begin if public.kick_ingestion_driver(1) then raise exception 'kick sent with no secrets'; end if; end $$;
commit;

-- rate limits and pruning (service role)
begin;
set local role service_role;
do $$
declare r jsonb;
begin
  perform ulm_test.expect_err($q$select public.mcp_rate_limit_consume(array['k1','k2'], array[1], 60)$q$, '22023');
  perform ulm_test.expect_err($q$select public.mcp_rate_limit_note_failure('f', 0, 60)$q$, '22023');
  if (public.mcp_rate_limit_consume(array['k1'], array[2], 3600) ->> 'allowed')::boolean is not true then raise exception 'first hit refused'; end if;
  if (public.mcp_rate_limit_consume(array['k1'], array[2], 3600) ->> 'allowed')::boolean is not true then raise exception 'second hit refused'; end if;
  r := public.mcp_rate_limit_consume(array['k1'], array[2], 3600);
  if (r ->> 'allowed')::boolean is not false or r ->> 'limited_key' <> 'k1' then raise exception 'third hit should be limited: %', r; end if;
  if (public.mcp_rate_limit_note_failure('f1', 2, 3600) ->> 'over_limit')::boolean is not false then raise exception 'failure 1 over limit'; end if;
  perform public.mcp_rate_limit_note_failure('f1', 2, 3600);
  if (public.mcp_rate_limit_note_failure('f1', 2, 3600) ->> 'over_limit')::boolean is not true then raise exception 'failure 3 not over limit'; end if;
  insert into public.mcp_rate_limit_buckets (bucket_key, window_start, hits) values ('old', now() - interval '3 hours', 1);
  if public.mcp_rate_limit_prune() < 1 then raise exception 'prune removed nothing'; end if;
  if exists (select 1 from public.mcp_rate_limit_buckets where bucket_key = 'old') then raise exception 'old bucket survived prune'; end if;
  insert into public.mcp_oauth_clients (client_id, redirect_uris, created_at) values ('stale-client', array['https://x.invalid/cb'], now() - interval '2 days');
  if public.mcp_oauth_prune_stale_clients() < 1 then raise exception 'stale client not pruned'; end if;
  if exists (select 1 from public.mcp_oauth_clients where client_id = 'stale-client') then raise exception 'stale client survived'; end if;
  if not exists (select 1 from public.mcp_oauth_clients where client_id = 'c1') then raise exception 'client in use was pruned'; end if;
end $$;
commit;

-- OAuth refresh grant: all four outcomes (service role)
insert into public.mcp_access_tokens (id, user_id, token_hash, token_last4, scopes, client_kind, label) values
  ('c7000000-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-00000000000c', repeat('1', 64), '1111', array['read','write'], 'mcp_oauth', 'old'),
  ('c7000000-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-00000000000c', repeat('2', 64), '2222', array['read'], 'mcp_oauth', 'dead');
update public.mcp_access_tokens set revoked_at = now() where id = 'c7000000-0000-0000-0000-000000000002';
insert into public.mcp_oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id) values
  (repeat('a', 64), 'c7000000-0000-0000-0000-000000000001', 'c1', 'cccccccc-0000-0000-0000-00000000000c'),
  (repeat('b', 64), 'c7000000-0000-0000-0000-000000000002', 'c1', 'cccccccc-0000-0000-0000-00000000000c');
begin;
set local role service_role;
do $$
declare r jsonb; new_id uuid;
begin
  perform ulm_test.expect_err($q$select public.mcp_oauth_refresh_grant(null, repeat('9',64), '9999', repeat('8',64), 'x', null)$q$, '22023');
  -- invalid
  r := public.mcp_oauth_refresh_grant(repeat('f', 64), repeat('3', 64), '3333', repeat('4', 64), 'new', now() + interval '1 day');
  if r ->> 'outcome' <> 'invalid' then raise exception 'unknown refresh token should be invalid: %', r; end if;
  if exists (select 1 from public.mcp_access_tokens where token_hash = repeat('3', 64)) then raise exception 'invalid grant minted a token'; end if;
  -- ok
  r := public.mcp_oauth_refresh_grant(repeat('a', 64), repeat('3', 64), '3333', repeat('4', 64), 'new', now() + interval '1 day');
  if r ->> 'outcome' <> 'ok' then raise exception 'grant should be ok: %', r; end if;
  if r ? 'repointed_scheduled_actions' then raise exception 'unexpected key in ok result'; end if;
  new_id := (r ->> 'access_token_id')::uuid;
  if (select revoked_at from public.mcp_access_tokens where id = 'c7000000-0000-0000-0000-000000000001') is null then raise exception 'old access token not revoked'; end if;
  if (select (revoked_at is null) and scopes = array['read','write'] and token_hash = repeat('3', 64) and user_id = 'cccccccc-0000-0000-0000-00000000000c'
        from public.mcp_access_tokens where id = new_id) is not true then raise exception 'new access token missing or wrong'; end if;
  if (select rotated_at from public.mcp_oauth_refresh_tokens where token_hash = repeat('a', 64)) is null then raise exception 'old refresh token not rotated'; end if;
  if not exists (select 1 from public.mcp_oauth_refresh_tokens where token_hash = repeat('4', 64) and access_token_id = new_id and rotated_at is null) then raise exception 'new refresh token missing'; end if;
  -- the new refresh token works too
  r := public.mcp_oauth_refresh_grant(repeat('4', 64), repeat('5', 64), '5555', repeat('6', 64), 'newer', now() + interval '1 day');
  if r ->> 'outcome' <> 'ok' then raise exception 'chained grant should be ok: %', r; end if;
  -- revoked access token behind the refresh token
  r := public.mcp_oauth_refresh_grant(repeat('b', 64), repeat('9', 64), '9999', repeat('0', 64), 'zombie', now() + interval '1 day');
  if r ->> 'outcome' <> 'revoked' then raise exception 'revoked pair should say revoked: %', r; end if;
  if exists (select 1 from public.mcp_access_tokens where token_hash = repeat('9', 64)) then raise exception 'revoked grant minted a token'; end if;
  -- reuse of an already-rotated token burns the whole chain
  r := public.mcp_oauth_refresh_grant(repeat('a', 64), repeat('7', 64), '7777', repeat('8', 64), 'replay', now() + interval '1 day');
  if r ->> 'outcome' <> 'reuse' then raise exception 'replayed token should be reuse: %', r; end if;
  if (r ->> 'burned_refresh_tokens')::int < 1 or (r ->> 'revoked_access_tokens')::int < 1 then raise exception 'reuse did not burn/revoke: %', r; end if;
  if exists (select 1 from public.mcp_access_tokens where token_hash in (repeat('3', 64), repeat('5', 64)) and revoked_at is null) then raise exception 'live token survived reuse'; end if;
  if exists (select 1 from public.mcp_access_tokens where token_hash = repeat('7', 64)) then raise exception 'reuse minted a token'; end if;
end $$;
commit;

-- live-token cap (trigger) and the signed-in user cannot call worker functions
do $$
declare i int;
begin
  for i in 1..30 loop
    begin
      insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('cccccccc-0000-0000-0000-00000000000c', md5('cap' || i) || md5('cap2' || i), 'cap1', array['read']);
    exception when others then
      if sqlerrm not like 'mcp_token_cap:%' then raise; end if;
      return;
    end;
  end loop;
  raise exception 'live-token cap never triggered';
end $$;

-- the safety net: a table created later gets row-level security on automatically
create table public.ulm_test_rls_probe (id int);
do $$ begin
  if not (select relrowsecurity from pg_class where oid = 'public.ulm_test_rls_probe'::regclass) then raise exception 'ensure_rls did not enable RLS on a new table'; end if;
end $$;
drop table public.ulm_test_rls_probe;

\echo == 5e. agent-job input limit, feedback notes (applied once, only about your own things, only readable by you)
-- C: feedback applied twice for one job leaves ONE note (the first stays); input exactly at the limit passes, one byte more is refused
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-0000-0000-00000000000c","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-00000000000c', true);
do $$
declare j uuid; j2 uuid; n int; v_n int; v_in jsonb;
begin
  j := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', '{"explanation":"twice"}'::jsonb, 5);
  perform public.claim_agent_jobs('self_mastery.teach_back_grade', 1, j, null);
  perform public.begin_agent_job_submit(j, null);
  if public.apply_agent_feedback_note(j, 'first note', 3, null) <> 1 then raise exception 'first apply'; end if;
  perform public.apply_agent_feedback_note(j, 'second try', 1, null);   -- must not fail and must not add a note
  select count(*) into n from public.ai_feedback_notes where agent_job_id = j;
  if n <> 1 then raise exception 'feedback applied twice for one job left % notes', n; end if;
  if (select feedback_text from public.ai_feedback_notes where agent_job_id = j) <> 'first note' then raise exception 'the second apply replaced the first note'; end if;

  -- the limit is on the text form of the input: build one of EXACTLY 131072 bytes
  v_n := 131072 - octet_length(jsonb_build_object('x', '')::text);
  v_in := jsonb_build_object('x', repeat('a', v_n));
  if octet_length(v_in::text) <> 131072 then raise exception 'test setup: input is % bytes, not 131072', octet_length(v_in::text); end if;
  j2 := public.enqueue_agent_job('self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', v_in, 5);
  if j2 is null then raise exception 'input exactly at the limit was refused'; end if;
  v_in := jsonb_build_object('x', repeat('a', v_n + 1));
  perform ulm_test.expect_msg(format('select public.enqueue_agent_job(%L, %L, %L, %L::jsonb, 5)',
            'self_mastery.teach_back_grade', 'lesson', 'c4000000-0000-0000-0000-000000000001', v_in::text), 'job input too large');
  perform set_config('ulm.job_c2', j2::text, false);
end $$;
commit;

-- the worker's bulk queueing has the same limit (service role)
begin;
set local role service_role;
do $$
declare v_n int; v_in jsonb;
begin
  v_n := 131072 - octet_length(jsonb_build_object('x', '')::text);
  v_in := jsonb_build_object('x', repeat('a', v_n));
  if octet_length(v_in::text) <> 131072 then raise exception 'test setup: input is % bytes, not 131072', octet_length(v_in::text); end if;
  if public.enqueue_book_stage_jobs('cccccccc-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', 'extracting_lessons',
       jsonb_build_array(jsonb_build_object('unit_id', 'limit_ok', 'input', v_in))) <> 1 then
    raise exception 'bulk input exactly at the limit was not queued';
  end if;
  v_in := jsonb_build_object('x', repeat('a', v_n + 1));
  perform ulm_test.expect_msg(format('select public.enqueue_book_stage_jobs(%L, %L, %L, %L::jsonb)',
            'cccccccc-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', 'extracting_lessons',
            jsonb_build_array(jsonb_build_object('unit_id', 'limit_over', 'input', v_in))::text), 'job input too large');
end $$;
commit;

-- a note cannot point at another user's card, lesson or job, even when it is written by the table owner (RLS does not apply to the owner)
do $$
declare a_job uuid; c_job uuid := current_setting('ulm.job_c2')::uuid; n int;
begin
  select id into a_job from public.agent_jobs where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' limit 1;
  if a_job is null then raise exception 'test setup: A has no job'; end if;
  perform ulm_test.expect_err($q$insert into public.ai_feedback_notes (user_id, kind, card_id, attempt_text, feedback_text)
            values ('cccccccc-0000-0000-0000-00000000000c', 'answer_feedback', 'a5000000-0000-0000-0000-000000000001', 'x', 'y')$q$, '%"ai_feedback_notes_card_same_user"%');
  perform ulm_test.expect_err($q$insert into public.ai_feedback_notes (user_id, kind, lesson_id, attempt_text, feedback_text)
            values ('cccccccc-0000-0000-0000-00000000000c', 'teach_back', 'a4000000-0000-0000-0000-000000000001', 'x', 'y')$q$, '%"ai_feedback_notes_lesson_same_user"%');
  perform ulm_test.expect_err(format($q$insert into public.ai_feedback_notes (user_id, kind, lesson_id, attempt_text, feedback_text, agent_job_id)
            values ('cccccccc-0000-0000-0000-00000000000c', 'teach_back', 'c4000000-0000-0000-0000-000000000001', 'x', 'y', %L)$q$, a_job), '%"ai_feedback_notes_job_same_user"%');
  -- the same inserts with C's OWN card, lesson and job work (so the refusals above are about whose they are, nothing else)
  insert into public.ai_feedback_notes (user_id, kind, lesson_id, attempt_text, feedback_text, agent_job_id)
    values ('cccccccc-0000-0000-0000-00000000000c', 'teach_back', 'c4000000-0000-0000-0000-000000000001', 'x', 'y', c_job);
  delete from public.ai_feedback_notes where agent_job_id = c_job;
  select count(*) into n from public.ai_feedback_notes where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  if n < 1 then raise exception 'test setup: A has no feedback note'; end if;
end $$;

-- B cannot read, change or delete A's notes
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
do $$
declare n bigint;
begin
  select count(*) into n from public.ai_feedback_notes where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' or card_id = 'a5000000-0000-0000-0000-000000000001';
  if n <> 0 then raise exception 'B can read % notes of A', n; end if;
  update public.ai_feedback_notes set feedback_text = 'hijacked' where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'B changed % notes of A', n; end if;
  delete from public.ai_feedback_notes where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'B deleted % notes of A', n; end if;
end $$;
commit;
do $$
begin
  if not exists (select 1 from public.ai_feedback_notes where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and feedback_text <> 'hijacked') then raise exception 'A note is gone or changed'; end if;
end $$;

\echo == 5f. key checks (second migration, 20261202000100_key_check_limit.sql): a signed-in person may start 10 in any 10 minutes
-- public.consume_key_check() is for SIGNED-IN callers only (authenticated): the limit is per person and the person is taken from auth.uid().
-- The server key (service_role) is not granted it: it has no caller, and the server never needs it (the app calls it as the signed-in person).
-- key_check_attempts has row security on and NO policy on purpose (named in section 1): only this function touches it.
-- (a) ten checks pass, the eleventh is refused with a wait time
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare i int; r jsonb;
begin
  for i in 1..10 loop
    r := public.consume_key_check();
    if (r->>'allowed')::boolean is not true then raise exception 'check % was refused: %', i, r; end if;
  end loop;
  r := public.consume_key_check();
  if (r->>'allowed')::boolean is not false then raise exception 'the 11th check was allowed'; end if;
  if (r->>'retry_after_seconds')::int not between 1 and 600 then raise exception 'odd retry_after_seconds: %', r; end if;
end $$;
commit;
-- (b) another person is not affected by A's checks
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
do $$
begin
  if (public.consume_key_check()->>'allowed')::boolean is not true then raise exception 'B was refused because of A'; end if;
end $$;
commit;
-- (c) the table cannot be read or written directly (signed in or signed out), and a signed-in person cannot reset their own count
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  perform ulm_test.expect_err($q$select count(*) from public.key_check_attempts$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.key_check_attempts (user_id) values (auth.uid())$q$, '42501');
  perform ulm_test.expect_err($q$update public.key_check_attempts set attempted_at = now() - interval '1 day'$q$, '42501');
  perform ulm_test.expect_err($q$delete from public.key_check_attempts$q$, '42501');
  if (public.consume_key_check()->>'allowed')::boolean is not false then raise exception 'A is no longer limited'; end if;
end $$;
commit;
begin;
set local role anon;
do $$
begin
  perform ulm_test.expect_err($q$select count(*) from public.key_check_attempts$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.key_check_attempts (user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a')$q$, '42501');
  perform ulm_test.expect_err($q$delete from public.key_check_attempts$q$, '42501');
end $$;
commit;
-- (d) who may call it: signed-in people only. Signed-out: no right to run it. The server key: no right either. No caller at all: refused (28000).
begin;
set local role anon;
do $$ begin perform ulm_test.expect_err($q$select public.consume_key_check()$q$, '42501'); end $$;
commit;
begin;
set local role service_role;
do $$ begin perform ulm_test.expect_err($q$select public.consume_key_check()$q$, '42501'); end $$;
commit;
do $$ begin perform ulm_test.expect_err($q$select public.consume_key_check()$q$, '28000'); end $$;   -- postgres role, no caller
-- (e) old attempts stop counting (window of 10 minutes) and very old rows are removed
update public.key_check_attempts set attempted_at = now() - interval '11 minutes' where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
insert into public.key_check_attempts (user_id, attempted_at) values ('aaaaaaaa-0000-0000-0000-00000000000a', now() - interval '2 days');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  if (public.consume_key_check()->>'allowed')::boolean is not true then raise exception 'A still refused after the window passed'; end if;
end $$;
commit;
do $$
begin
  if exists (select 1 from public.key_check_attempts where attempted_at < now() - interval '1 day') then raise exception 'rows older than a day were kept'; end if;
  if (select count(*) from public.key_check_attempts where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and attempted_at > now() - interval '10 minutes') <> 1 then raise exception 'expected exactly one new row for A inside the window'; end if;
end $$;
-- (f) deleting the account removes the attempts: checked for A in section 9 (every table with a user_id)

\echo == 5h. a book's final test (file 20261203000400): a person of its own (D) starts one, answers once, and the same answer is not counted again
insert into auth.users (id, aud, role, email) values ('dddddddd-0000-0000-0000-00000000000d', 'authenticated', 'authenticated', 'final-test@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-0000-0000-00000000000d","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'dddddddd-0000-0000-0000-00000000000d', true);
insert into public.books (id, title, status) values ('d1000000-0000-0000-0000-0000000000f7', 'Book with a final test', 'ready');
insert into public.book_sections (id, book_id, title) values ('d2000000-0000-0000-0000-0000000000f7', 'd1000000-0000-0000-0000-0000000000f7', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('d3000000-0000-0000-0000-0000000000f7', 'd1000000-0000-0000-0000-0000000000f7', 'd2000000-0000-0000-0000-0000000000f7', 'chunk');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote)
  select ('d4000000-0000-0000-0000-0000000007f' || g)::uuid, 'd1000000-0000-0000-0000-0000000000f7', 'd2000000-0000-0000-0000-0000000000f7', 'd3000000-0000-0000-0000-0000000000f7', 'F' || g, 'q' from generate_series(1, 3) g;
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer)
  select ('d5000000-0000-0000-0000-0000000007f' || g)::uuid, ('d4000000-0000-0000-0000-0000000007f' || g)::uuid, 'd1000000-0000-0000-0000-0000000000f7', 'free_recall', 'Q?', 'A.' from generate_series(1, 3) g;
insert into public.card_states (card_id) select ('d5000000-0000-0000-0000-0000000007f' || g)::uuid from generate_series(1, 3) g;
update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 1, learning_steps = 0, last_rating = 3, last_review_at = now() - interval '2 days', due_at = now() + interval '1 day'
  where book_id = 'd1000000-0000-0000-0000-0000000000f7';
do $$
declare
  t uuid;
  c uuid;
  st jsonb := jsonb_build_object('reps', 2, 'stability', 6, 'difficulty', 5, 'due_at', now() + interval '3 days', 'state', 'review', 'learning_steps', 0);
begin
  if (public.book_test_overview('d1000000-0000-0000-0000-0000000000f7')->>'learned')::int <> 3 then raise exception 'final test: 3 learned ideas expected'; end if;
  t := public.start_book_test('d1000000-0000-0000-0000-0000000000f7');
  if public.start_book_test('d1000000-0000-0000-0000-0000000000f7') <> t then raise exception 'final test: a second start made another test'; end if;
  select card_id into c from public.book_test_questions where test_id = t order by position limit 1;
  if public.answer_book_test(t, c, 3::smallint, 1000, 'mine', st)->>'status' <> 'recorded' then raise exception 'final test: answer not recorded'; end if;
  if public.answer_book_test(t, c, 1::smallint, 1000, 'mine', st)->>'status' <> 'already' then raise exception 'final test: an answer counted twice'; end if;
  if (select count(*) from public.reviews where card_id = c) <> 1 then raise exception 'final test: expected exactly one review'; end if;
  perform ulm_test.expect_err(format($q$update public.book_tests set passed = true, finished_at = now() where id = %L$q$, t), '42501'); -- a person could mark their own book mastered
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-0000-0000-00000000000d","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', 'dddddddd-0000-0000-0000-00000000000d', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.start_book_test('d1000000-0000-0000-0000-0000000000f7')$q$, '42501'); -- a connector session started a final test
  if exists (select 1 from public.book_tests) then raise exception 'a connector session reads final tests'; end if;
end $$;
commit;
select public.purge_user_data('dddddddd-0000-0000-0000-00000000000d');

\echo == 5i. free recall (file 20261203000600): a person of its own (E) saves one, saving again replaces the text until an idea is marked, then keeps it
insert into auth.users (id, aud, role, email) values ('eeeeeeee-0000-0000-0000-00000000000e', 'authenticated', 'authenticated', 'recall@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-00000000000e","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'eeeeeeee-0000-0000-0000-00000000000e', true);
insert into public.books (id, title, status) values ('e1000000-0000-0000-0000-0000000000f1', 'Book to recall', 'ready');
insert into public.book_sections (id, book_id, title) values ('e2000000-0000-0000-0000-0000000000f1', 'e1000000-0000-0000-0000-0000000000f1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('e3000000-0000-0000-0000-0000000000f1', 'e1000000-0000-0000-0000-0000000000f1', 'e2000000-0000-0000-0000-0000000000f1', 'chunk');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote)
  select ('e4000000-0000-0000-0000-0000000000f' || g)::uuid, 'e1000000-0000-0000-0000-0000000000f1', 'e2000000-0000-0000-0000-0000000000f1', 'e3000000-0000-0000-0000-0000000000f1', 'R' || g, 'q' from generate_series(1, 2) g;
do $$
declare r uuid := 'e6000000-0000-0000-0000-0000000000f1'; b uuid := 'e1000000-0000-0000-0000-0000000000f1';
begin
  if public.save_recall(r, b, 'first') <> 'saved' then raise exception 'recall: not saved'; end if;
  if public.save_recall(r, b, 'second') <> 'replaced' then raise exception 'recall: the same id was not replaced'; end if;
  if (select count(*) from public.book_recalls) <> 1 or (select count(*) from public.book_recall_ideas) <> 2 then raise exception 'recall: expected one recall with two ideas'; end if;
  update public.book_recall_ideas set mark = 'remembered' where lesson_id = 'e4000000-0000-0000-0000-0000000000f1';
  if public.save_recall(r, b, 'third') <> 'kept' then raise exception 'recall: a marked recall was changed'; end if;
  if (select written from public.book_recalls where id = r) <> 'second' then raise exception 'recall: the text of a marked recall changed'; end if;
  perform ulm_test.expect_err($q$update public.book_recalls set made_at = now() - interval '1 year'$q$, '42501'); -- a recall's date could be changed
  perform ulm_test.expect_err($q$update public.book_recall_ideas set lesson_id = 'e4000000-0000-0000-0000-0000000000f2'$q$, '42501'); -- an idea row could be moved
  perform ulm_test.expect_err($q$update public.book_recall_ideas set mark = 'perfect'$q$, '23514'); -- any mark was accepted
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-00000000000e","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', 'eeeeeeee-0000-0000-0000-00000000000e', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.save_recall('e6000000-0000-0000-0000-0000000000f2', 'e1000000-0000-0000-0000-0000000000f1', 'by an app')$q$, '42501'); -- a connector session saved a recall
  if exists (select 1 from public.book_recalls) or exists (select 1 from public.book_recall_ideas) then raise exception 'a connector session reads recalls'; end if;
end $$;
commit;
select public.purge_user_data('eeeeeeee-0000-0000-0000-00000000000e');

\echo == 5j. importance ranking (file 20261203000700): a person of its own (F) claims, saves a whole ranking in one step, and cannot pass the limit on core ideas
insert into auth.users (id, aud, role, email) values ('f0000000-0000-0000-0000-00000000000f', 'authenticated', 'authenticated', 'ranking@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-0000-0000-00000000000f","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-00000000000f', true);
insert into public.books (id, title, status) values ('f1000000-0000-0000-0000-0000000000a1', 'Book to rank', 'ready'), ('f1000000-0000-0000-0000-0000000000b1', 'Another book', 'ready');
insert into public.book_sections (id, book_id, title) values ('f2000000-0000-0000-0000-0000000000a1', 'f1000000-0000-0000-0000-0000000000a1', 'S'), ('f2000000-0000-0000-0000-0000000000b1', 'f1000000-0000-0000-0000-0000000000b1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('f3000000-0000-0000-0000-0000000000a1', 'f1000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-0000000000a1', 'chunk'), ('f3000000-0000-0000-0000-0000000000b1', 'f1000000-0000-0000-0000-0000000000b1', 'f2000000-0000-0000-0000-0000000000b1', 'chunk');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote)
  select ('f4000000-0000-0000-0000-0000000000a' || g)::uuid, 'f1000000-0000-0000-0000-0000000000a1', 'f2000000-0000-0000-0000-0000000000a1', 'f3000000-0000-0000-0000-0000000000a1', 'K' || g, 'q' from generate_series(1, 6) g;
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('f4000000-0000-0000-0000-0000000000b1', 'f1000000-0000-0000-0000-0000000000b1', 'f2000000-0000-0000-0000-0000000000b1', 'f3000000-0000-0000-0000-0000000000b1', 'Elsewhere', 'q');
do $$
declare
  b uuid := 'f1000000-0000-0000-0000-0000000000a1';
  c1 uuid := 'f6000000-0000-0000-0000-0000000000c1';
  c2 uuid := 'f6000000-0000-0000-0000-0000000000c2';
  six jsonb;
  three jsonb;
begin
  -- six ideas: at most two may be core (a fifth, rounded up)
  select jsonb_agg(jsonb_build_object('lesson_id', id, 'tier', case when title in ('K1', 'K2') then 'core' else 'useful' end, 'reason', 'r') order by title) into six from public.lessons where book_id = b;
  three := jsonb_set(six, '{2,tier}', '"core"');
  if public.claim_ranking(b, c1) <> 'claimed' then raise exception 'ranking: the first claim was not given'; end if;
  if public.claim_ranking(b, c2) <> 'busy' then raise exception 'ranking: a second claim was given'; end if;
  if public.save_ranking(b, c2, six, 0) <> 'lost' then raise exception 'ranking: saved without the claim'; end if;
  perform public.release_ranking(b, c2);
  if (select claim from public.book_rankings where book_id = b) is distinct from c1 then raise exception 'ranking: another claim was released'; end if;
  perform ulm_test.expect_err(format($q$select public.save_ranking(%L, %L, %L::jsonb, 0)$q$, b, c1, three), '%too many core%');
  if public.save_ranking(b, c1, jsonb_set(six, '{5,lesson_id}', '"f4000000-0000-0000-0000-0000000000b1"'), 0) <> 'changed' then raise exception 'ranking: an idea of another book was ranked'; end if;
  perform ulm_test.expect_err(format($q$select public.save_ranking(%L, %L, %L::jsonb, 0)$q$, b, c1, jsonb_set(six, '{3,tier}', '"vital"')), '23514'); -- any group was accepted
  perform ulm_test.expect_err(format($q$select public.save_ranking(%L, %L, %L::jsonb, 0)$q$, b, c1, jsonb_set(six, '{3,reason}', '"   "')), '23514'); -- a blank reason was accepted
  if exists (select 1 from public.lesson_importance) then raise exception 'ranking: a refused save left rows'; end if;
  if public.save_ranking(b, c1, six, 0) <> 'saved' then raise exception 'ranking: not saved'; end if;
  if (select count(*) from public.lesson_importance where book_id = b) <> 6 or (select count(*) from public.book_rankings where book_id = b and claim is null and ideas = 6 and ranked_at is not null) <> 1 then raise exception 'ranking: expected six ranked ideas and no claim left'; end if;
  -- ranking again replaces the whole ranking
  if public.claim_ranking(b, c2) <> 'claimed' or public.save_ranking(b, c2, jsonb_set(six, '{1,tier}', '"nice"'), 1) <> 'saved' then raise exception 'ranking: could not rank again'; end if;
  if (select count(*) from public.lesson_importance where book_id = b) <> 6 or (select count(*) from public.lesson_importance where book_id = b and tier = 'core') <> 1 then raise exception 'ranking: the earlier ranking was not replaced'; end if;
  -- an abandoned claim runs out; dropping the new one keeps the ranking
  if public.claim_ranking(b, c1) <> 'claimed' then raise exception 'ranking: no claim after a save'; end if;
  update public.book_rankings set claimed_at = now() - interval '3 minutes' where book_id = b;
  if public.claim_ranking(b, c2) <> 'claimed' then raise exception 'ranking: an abandoned claim still held the book'; end if;
  perform public.release_ranking(b, c2);
  if (select claim from public.book_rankings where book_id = b) is not null or (select count(*) from public.lesson_importance where book_id = b) <> 6 then raise exception 'ranking: releasing did not just drop the claim'; end if;
  perform ulm_test.expect_err($q$update public.book_rankings set book_id = 'f1000000-0000-0000-0000-0000000000b1'$q$, '42501'); -- a ranking could be moved to another book
  perform ulm_test.expect_err($q$update public.lesson_importance set tier = 'core'$q$, '42501'); -- a group could be rewritten past the limit
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-0000-0000-00000000000f","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-00000000000f', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.claim_ranking('f1000000-0000-0000-0000-0000000000b1', 'f6000000-0000-0000-0000-0000000000c3')$q$, '42501'); -- a connector session claimed a ranking
  if exists (select 1 from public.book_rankings) then raise exception 'a connector session reads rankings'; end if;
  if exists (select 1 from public.lesson_importance) then raise exception 'a connector session reads ranked ideas'; end if;
end $$;
commit;
-- even a privileged writer cannot tie one person's ranking to another's book or idea
do $$
begin
  perform ulm_test.expect_err($q$insert into public.book_rankings (user_id, book_id) values ('f0000000-0000-0000-0000-00000000000f', 'a1000000-0000-0000-0000-000000000001')$q$, '23503');
  perform ulm_test.expect_err($q$insert into public.lesson_importance (user_id, book_id, lesson_id, tier, reason) values ('f0000000-0000-0000-0000-00000000000f', 'f1000000-0000-0000-0000-0000000000a1', 'a4000000-0000-0000-0000-000000000001', 'core', 'r')$q$, '23503');
end $$;
-- an idea's group goes with the idea
delete from public.lessons where id = 'f4000000-0000-0000-0000-0000000000a6';
do $$ begin if (select count(*) from public.lesson_importance where user_id = 'f0000000-0000-0000-0000-00000000000f') <> 5 then raise exception 'ranking: a deleted idea kept its group'; end if; end $$;
-- a book in the bin is not ranked
update public.books set deleted_at = now() where id = 'f1000000-0000-0000-0000-0000000000b1';
-- the functions hold that rule themselves, shown where no row rule applies (the row rule on books already hides a binned book from its owner)
begin;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-0000-0000-00000000000f","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-00000000000f', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.claim_ranking('f1000000-0000-0000-0000-0000000000b1', 'f6000000-0000-0000-0000-0000000000c5')$q$, '%book not available%');
  perform ulm_test.expect_err($q$select public.save_ranking('f1000000-0000-0000-0000-0000000000b1', 'f6000000-0000-0000-0000-0000000000c5', '[]'::jsonb, 0)$q$, '%book not available%');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-0000-0000-00000000000f","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-00000000000f', true);
do $$ begin perform ulm_test.expect_err($q$select public.claim_ranking('f1000000-0000-0000-0000-0000000000b1', 'f6000000-0000-0000-0000-0000000000c4')$q$, '%book not available%'); end $$;
commit;
select public.purge_user_data('f0000000-0000-0000-0000-00000000000f');
do $$ begin if exists (select 1 from public.book_rankings where user_id = 'f0000000-0000-0000-0000-00000000000f') or exists (select 1 from public.lesson_importance where user_id = 'f0000000-0000-0000-0000-00000000000f') then raise exception 'ranking: rows left after the account was purged'; end if; end $$;

\echo == 5k. goals (file 20261203000900): a person of their own (F) sets one on their own book, not on another's; only the goal can change; a connector session sees none
insert into auth.users (id, aud, role, email) values ('ffffffff-0000-0000-0000-00000000000f', 'authenticated', 'authenticated', 'goal@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-00000000000f","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'ffffffff-0000-0000-0000-00000000000f', true);
insert into public.books (id, title, status) values ('f1000000-0000-0000-0000-0000000000f1', 'Book for a goal', 'ready');
do $$
begin
  insert into public.book_goals (user_id, book_id, goal) values (auth.uid(), 'f1000000-0000-0000-0000-0000000000f1', 'Charisma');
  update public.book_goals set goal = 'Calm';
  if (select count(*) from public.book_goals) <> 1 then raise exception 'goals: expected the own one only'; end if;
  perform ulm_test.expect_err($q$insert into public.book_goals (user_id, book_id, goal) values (auth.uid(), 'a1000000-0000-0000-0000-000000000001', 'x')$q$, '23503'); -- a goal on another person's book
  perform ulm_test.expect_err($q$insert into public.book_goals (user_id, book_id, goal) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001', 'x')$q$, '42501'); -- a goal for another person
  perform ulm_test.expect_err($q$update public.book_goals set book_id = 'a1000000-0000-0000-0000-000000000001'$q$, '42501'); -- a goal could be moved
  perform ulm_test.expect_err($q$update public.book_goals set goal = '  '$q$, '23514'); -- an empty goal
  perform ulm_test.expect_err($q$update public.book_goals set goal = repeat('x', 41)$q$, '23514'); -- an endless goal
  -- learning notes (file 20261222000100): the same rules
  insert into public.book_notes (user_id, book_id, body, waiting) values (auth.uid(), 'f1000000-0000-0000-0000-0000000000f1', 'Small steps', 'Small steps');
  update public.book_notes set body = 'Smaller steps', waiting = '';
  if (select count(*) from public.book_notes) <> 1 then raise exception 'notes: expected the own one only'; end if;
  perform ulm_test.expect_err($q$insert into public.book_notes (user_id, book_id, body) values (auth.uid(), 'a1000000-0000-0000-0000-000000000001', 'x')$q$, '23503'); -- notes on another person's book
  perform ulm_test.expect_err($q$insert into public.book_notes (user_id, book_id, body) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001', 'x')$q$, '42501'); -- notes for another person
  perform ulm_test.expect_err($q$update public.book_notes set book_id = 'a1000000-0000-0000-0000-000000000001'$q$, '42501'); -- notes could be moved
  perform ulm_test.expect_err($q$update public.book_notes set body = ' '$q$, '23514'); -- empty notes
  perform ulm_test.expect_err($q$update public.book_notes set waiting = repeat('x', 20001)$q$, '23514'); -- endless notes
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-00000000000f","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', 'ffffffff-0000-0000-0000-00000000000f', true);
do $$
begin
  if exists (select 1 from public.book_goals) then raise exception 'a connector session reads goals'; end if;
  if exists (select 1 from public.book_notes) then raise exception 'a connector session reads notes'; end if;
  perform ulm_test.expect_err($q$insert into public.book_notes (user_id, book_id, body) values (auth.uid(), 'f1000000-0000-0000-0000-0000000000f1', 'x')$q$, '42501'); -- a connector session wrote notes
  perform ulm_test.expect_err($q$insert into public.book_goals (user_id, book_id, goal) values (auth.uid(), 'f1000000-0000-0000-0000-0000000000f1', 'x')$q$, '42501'); -- a connector session set a goal
end $$;
commit;
select public.purge_user_data('ffffffff-0000-0000-0000-00000000000f');

\echo == 5l. foundations and comparisons (file 20261203001000): a person of their own (G) claims, saves each answer in one step, and ties nothing to what is not theirs
insert into auth.users (id, aud, role, email) values ('9a000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'foundations@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9a000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9a000000-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, status) values ('9a100000-0000-0000-0000-0000000000a1', 'First book', 'ready'), ('9a100000-0000-0000-0000-0000000000b1', 'Second book', 'ready');
insert into public.book_sections (id, book_id, title) values ('9a200000-0000-0000-0000-0000000000a1', '9a100000-0000-0000-0000-0000000000a1', 'S'), ('9a200000-0000-0000-0000-0000000000b1', '9a100000-0000-0000-0000-0000000000b1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('9a300000-0000-0000-0000-0000000000a1', '9a100000-0000-0000-0000-0000000000a1', '9a200000-0000-0000-0000-0000000000a1', 'chunk'), ('9a300000-0000-0000-0000-0000000000b1', '9a100000-0000-0000-0000-0000000000b1', '9a200000-0000-0000-0000-0000000000b1', 'chunk');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote)
  select ('9a400000-0000-0000-0000-0000000000a' || g)::uuid, '9a100000-0000-0000-0000-0000000000a1', '9a200000-0000-0000-0000-0000000000a1', '9a300000-0000-0000-0000-0000000000a1', 'M' || g, 'q' from generate_series(1, 3) g;
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('9a400000-0000-0000-0000-0000000000b1', '9a100000-0000-0000-0000-0000000000b1', '9a200000-0000-0000-0000-0000000000b1', '9a300000-0000-0000-0000-0000000000b1', 'Elsewhere', 'q');
do $$
declare
  b uuid := '9a100000-0000-0000-0000-0000000000a1';
  l1 uuid := '9a400000-0000-0000-0000-0000000000a1';
  l2 uuid := '9a400000-0000-0000-0000-0000000000a2';
  l3 uuid := '9a400000-0000-0000-0000-0000000000a3';
  lb uuid := '9a400000-0000-0000-0000-0000000000b1';
  c1 uuid := '9a600000-0000-0000-0000-0000000000c1';
  c2 uuid := '9a600000-0000-0000-0000-0000000000c2';
  sent uuid[];
  links jsonb;
  pair jsonb;
begin
  sent := array[l1, l2, l3];
  links := jsonb_build_array(jsonb_build_object('lesson_id', l2, 'needs_id', l1), jsonb_build_object('lesson_id', l3, 'needs_id', l2));
  if public.claim_prerequisites(b, c1) <> 'claimed' then raise exception 'foundations: the first claim was not given'; end if;
  if public.claim_prerequisites(b, c2) <> 'busy' then raise exception 'foundations: a second claim was given'; end if;
  if public.save_prerequisites(b, c2, sent, links, 0) <> 'lost' then raise exception 'foundations: saved without the claim'; end if;
  perform public.release_prerequisites(b, c2);
  if (select claim from public.book_prerequisites where book_id = b) is distinct from c1 then raise exception 'foundations: another claim was released'; end if;
  if public.save_prerequisites(b, c1, array[l1, l2, lb], '[]'::jsonb, 0) <> 'changed' then raise exception 'foundations: an idea of another book was taken'; end if;
  perform ulm_test.expect_err(format($q$select public.save_prerequisites(%L, %L, %L::uuid[], %L::jsonb, 0)$q$, b, c1, sent, jsonb_build_array(jsonb_build_object('lesson_id', l1, 'needs_id', lb))), '%outside the ideas sent%');
  perform ulm_test.expect_err(format($q$select public.save_prerequisites(%L, %L, '{}'::uuid[], '[]'::jsonb, 0)$q$, b, c1), '%nothing to save%');
  perform ulm_test.expect_err(format($q$select public.save_prerequisites(%L, %L, %L::uuid[], %L::jsonb, 0)$q$, b, c1, sent, jsonb_build_array(jsonb_build_object('lesson_id', l1, 'needs_id', l1))), '23514'); -- an idea built on itself
  perform ulm_test.expect_err(format($q$select public.save_prerequisites(%L, %L, %L::uuid[], %L::jsonb, -1)$q$, b, c1, sent, links), '23514'); -- fewer than no links left out
  if exists (select 1 from public.lesson_prerequisites) then raise exception 'foundations: a refused save left rows'; end if;
  if public.save_prerequisites(b, c1, sent, links, 1) <> 'saved' then raise exception 'foundations: not saved'; end if;
  if (select count(*) from public.lesson_prerequisites) <> 2 or (select count(*) from public.book_prerequisites where claim is null and found_at is not null and dropped = 1 and cardinality(lesson_ids) = 3) <> 1 then raise exception 'foundations: expected two links and no claim left'; end if;
  -- looking again replaces every link
  if public.claim_prerequisites(b, c2) <> 'claimed' or public.save_prerequisites(b, c2, sent, jsonb_build_array(jsonb_build_object('lesson_id', l2, 'needs_id', l1)), 0) <> 'saved' then raise exception 'foundations: could not look again'; end if;
  if (select count(*) from public.lesson_prerequisites) <> 1 then raise exception 'foundations: the earlier links were not replaced'; end if;
  -- an abandoned claim runs out; dropping the new one keeps the answer
  if public.claim_prerequisites(b, c1) <> 'claimed' then raise exception 'foundations: no claim after a save'; end if;
  update public.book_prerequisites set claimed_at = now() - interval '3 minutes' where book_id = b;
  if public.claim_prerequisites(b, c2) <> 'claimed' then raise exception 'foundations: an abandoned claim still held the book'; end if;
  perform public.release_prerequisites(b, c2);
  if (select claim from public.book_prerequisites where book_id = b) is not null or (select count(*) from public.lesson_prerequisites) <> 1 then raise exception 'foundations: releasing did not just drop the claim'; end if;
  perform ulm_test.expect_err(format($q$update public.book_prerequisites set book_id = %L$q$, '9a100000-0000-0000-0000-0000000000b1'), '42501'); -- an answer could be moved to another book
  perform ulm_test.expect_err(format($q$update public.lesson_prerequisites set needs_id = %L$q$, l3), '42501'); -- a link could be rewritten

  pair := jsonb_build_array(jsonb_build_object('lesson_id', l1, 'reason', 'one'), jsonb_build_object('lesson_id', lb, 'reason', 'two'));
  if public.claim_comparison(l1, c1) <> 'claimed' then raise exception 'comparison: the first claim was not given'; end if;
  if public.claim_comparison(l1, c2) <> 'busy' then raise exception 'comparison: a second claim was given'; end if;
  if public.save_comparison(l1, c2, 'agree', pair) <> 'lost' then raise exception 'comparison: saved without the claim'; end if;
  perform public.release_comparison(l1, c2);
  if (select claim from public.concept_comparisons where anchor_id = l1) is distinct from c1 then raise exception 'comparison: another claim was released'; end if;
  if public.save_comparison(l1, c1, 'agree', jsonb_build_array(jsonb_build_object('lesson_id', l1, 'reason', 'r'), jsonb_build_object('lesson_id', l2, 'reason', 'r'))) <> 'changed' then raise exception 'comparison: one book alone was compared'; end if;
  if public.save_comparison(l1, c1, 'agree', jsonb_build_array(jsonb_build_object('lesson_id', l2, 'reason', 'r'), jsonb_build_object('lesson_id', lb, 'reason', 'r'))) <> 'changed' then raise exception 'comparison: filed under an idea that was not compared'; end if;
  if public.save_comparison(l1, c1, 'agree', '[]'::jsonb) <> 'changed' then raise exception 'comparison: saved with nothing compared'; end if;
  perform ulm_test.expect_err(format($q$select public.save_comparison(%L, %L, null, %L::jsonb)$q$, l1, c1, pair), '%nothing to save%');
  perform ulm_test.expect_err(format($q$select public.save_comparison(%L, %L, 'maybe', %L::jsonb)$q$, l1, c1, pair), '23514'); -- any verdict was accepted
  perform ulm_test.expect_err(format($q$select public.save_comparison(%L, %L, 'agree', %L::jsonb)$q$, l1, c1, jsonb_set(pair, '{1,reason}', '"   "')), '23514'); -- a blank reason
  perform ulm_test.expect_err(format($q$select public.save_comparison(%L, %L, 'agree', %L::jsonb)$q$, l1, c1, jsonb_set(pair, '{1,reason}', to_jsonb(repeat('x', 301)))), '23514'); -- an endless reason
  if exists (select 1 from public.comparison_reasons) then raise exception 'comparison: a refused save left rows'; end if;
  if public.save_comparison(l1, c1, 'partly', pair) <> 'saved' then raise exception 'comparison: not saved'; end if;
  if (select count(*) from public.comparison_reasons) <> 2 or (select count(*) from public.concept_comparisons where stance = 'partly' and lesson_count = 2 and claim is null and compared_at is not null) <> 1 then raise exception 'comparison: expected two reasons, the count of lessons compared and no claim left'; end if;
  if public.claim_comparison(l1, c2) <> 'claimed' or public.save_comparison(l1, c2, 'clash', pair) <> 'saved' then raise exception 'comparison: could not ask again'; end if;
  if (select count(*) from public.comparison_reasons) <> 2 or (select stance from public.concept_comparisons where anchor_id = l1) <> 'clash' then raise exception 'comparison: the earlier answer was not replaced'; end if;
  if public.claim_comparison(l1, c1) <> 'claimed' then raise exception 'comparison: no claim after a save'; end if;
  update public.concept_comparisons set claimed_at = now() - interval '3 minutes' where anchor_id = l1;
  if public.claim_comparison(l1, c2) <> 'claimed' then raise exception 'comparison: an abandoned claim still held the idea'; end if;
  perform public.release_comparison(l1, c2);
  if (select claim from public.concept_comparisons where anchor_id = l1) is not null then raise exception 'comparison: releasing did not drop the claim'; end if;
  perform ulm_test.expect_err(format($q$update public.concept_comparisons set anchor_id = %L$q$, lb), '42501'); -- an answer could be moved to another idea
  perform ulm_test.expect_err($q$update public.comparison_reasons set reason = 'mine'$q$, '42501'); -- a reason could be rewritten
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9a000000-0000-0000-0000-00000000000a","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', '9a000000-0000-0000-0000-00000000000a', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.claim_prerequisites('9a100000-0000-0000-0000-0000000000b1', '9a600000-0000-0000-0000-0000000000c3')$q$, '42501'); -- a connector session claimed a book
  perform ulm_test.expect_err($q$select public.claim_comparison('9a400000-0000-0000-0000-0000000000b1', '9a600000-0000-0000-0000-0000000000c3')$q$, '42501'); -- a connector session claimed a comparison
  if exists (select 1 from public.book_prerequisites) or exists (select 1 from public.lesson_prerequisites) then raise exception 'a connector session reads what builds on what'; end if;
  if exists (select 1 from public.concept_comparisons) or exists (select 1 from public.comparison_reasons) then raise exception 'a connector session reads comparisons'; end if;
end $$;
commit;
-- even a privileged writer cannot tie one person's rows to another's book or idea
do $$
begin
  perform ulm_test.expect_err($q$insert into public.book_prerequisites (user_id, book_id) values ('9a000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001')$q$, '23503');
  perform ulm_test.expect_err($q$insert into public.lesson_prerequisites (user_id, book_id, lesson_id, needs_id) values ('9a000000-0000-0000-0000-00000000000a', '9a100000-0000-0000-0000-0000000000a1', '9a400000-0000-0000-0000-0000000000a1', 'a4000000-0000-0000-0000-000000000001')$q$, '23503');
  perform ulm_test.expect_err($q$insert into public.concept_comparisons (user_id, anchor_id) values ('9a000000-0000-0000-0000-00000000000a', 'a4000000-0000-0000-0000-000000000001')$q$, '23503');
  perform ulm_test.expect_err($q$insert into public.comparison_reasons (user_id, anchor_id, lesson_id, reason) values ('9a000000-0000-0000-0000-00000000000a', '9a400000-0000-0000-0000-0000000000a1', 'a4000000-0000-0000-0000-000000000001', 'r')$q$, '23503');
end $$;
-- a link goes with the idea at either end
delete from public.lessons where id = '9a400000-0000-0000-0000-0000000000a2';
do $$ begin if exists (select 1 from public.lesson_prerequisites where user_id = '9a000000-0000-0000-0000-00000000000a') then raise exception 'foundations: a link outlived one of its ideas'; end if; end $$;
-- a book in the bin: the functions hold that rule themselves, shown where no row rule applies (the row rule on books already hides a binned book from its owner)
update public.books set deleted_at = now() where id = '9a100000-0000-0000-0000-0000000000b1';
begin;
select set_config('request.jwt.claims', '{"sub":"9a000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9a000000-0000-0000-0000-00000000000a', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.claim_prerequisites('9a100000-0000-0000-0000-0000000000b1', '9a600000-0000-0000-0000-0000000000c4')$q$, '%book not available%');
  perform ulm_test.expect_err($q$select public.save_prerequisites('9a100000-0000-0000-0000-0000000000b1', '9a600000-0000-0000-0000-0000000000c4', array['9a400000-0000-0000-0000-0000000000b1']::uuid[], '[]'::jsonb, 0)$q$, '%book not available%');
  perform ulm_test.expect_err($q$select public.claim_comparison('9a400000-0000-0000-0000-0000000000b1', '9a600000-0000-0000-0000-0000000000c4')$q$, '%idea not available%');
  if public.claim_comparison('9a400000-0000-0000-0000-0000000000a1', '9a600000-0000-0000-0000-0000000000c5') <> 'claimed' then raise exception 'comparison: no claim'; end if;
  if public.save_comparison('9a400000-0000-0000-0000-0000000000a1', '9a600000-0000-0000-0000-0000000000c5', 'agree', jsonb_build_array(jsonb_build_object('lesson_id', '9a400000-0000-0000-0000-0000000000a1', 'reason', 'r'), jsonb_build_object('lesson_id', '9a400000-0000-0000-0000-0000000000b1', 'reason', 'r'))) <> 'changed' then raise exception 'comparison: a binned book was compared'; end if;
  perform public.release_comparison('9a400000-0000-0000-0000-0000000000a1', '9a600000-0000-0000-0000-0000000000c5');
end $$;
commit;
-- a reason goes with its idea
delete from public.lessons where id = '9a400000-0000-0000-0000-0000000000b1';
do $$ begin if (select count(*) from public.comparison_reasons where user_id = '9a000000-0000-0000-0000-00000000000a') <> 1 then raise exception 'comparison: a reason outlived its idea'; end if; end $$;
select public.purge_user_data('9a000000-0000-0000-0000-00000000000a');
do $$ begin if exists (select 1 from public.book_prerequisites where user_id = '9a000000-0000-0000-0000-00000000000a') or exists (select 1 from public.lesson_prerequisites where user_id = '9a000000-0000-0000-0000-00000000000a') or exists (select 1 from public.concept_comparisons where user_id = '9a000000-0000-0000-0000-00000000000a') or exists (select 1 from public.comparison_reasons where user_id = '9a000000-0000-0000-0000-00000000000a') then raise exception 'foundations: rows left after the account was purged'; end if; end $$;

\echo == 5m. shared library (file 20261203001200): an outsider and a connector session see no group; every write goes through a function; leaving ends it
insert into auth.users (id, aud, role, email) values ('ffffffff-0000-0000-0000-00000000000f', 'authenticated', 'authenticated', 'group@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-00000000000f","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'ffffffff-0000-0000-0000-00000000000f', true);
insert into public.books (id, title, status) values ('f1000000-0000-0000-0000-0000000000f1', 'Book to share', 'ready');
insert into public.lessons (book_id, title, provenance_quote) values ('f1000000-0000-0000-0000-0000000000f1', 'L', 'q');
do $$
declare g uuid; code text;
begin
  if exists (select id from public.study_groups) or exists (select 1 from public.group_members) or exists (select 1 from public.group_books) then raise exception 'an outsider sees a group'; end if;
  perform ulm_test.expect_err($q$select code from public.study_groups$q$, '42501');
  perform ulm_test.expect_err($q$select * from public.group_join_tries$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.group_members (group_id, user_id, shown_name) values ('ad000000-0000-0000-0000-000000000001', auth.uid(), 'x')$q$, '42501'); -- joining without the code
  perform ulm_test.expect_err($q$select public.new_group_code()$q$, '42501');
  perform ulm_test.expect_err($q$select public.group_caller()$q$, '42501');
  perform ulm_test.expect_err($q$select public.share_group_book('ad000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-0000000000f1')$q$, '42501'); -- into a group of others
  if public.group_code('ad000000-0000-0000-0000-000000000001') is not null then raise exception 'an outsider reads a code'; end if;
  if public.join_group('nothing', 'F') is not null then raise exception 'joined with a wrong code'; end if;
  g := public.make_group('Mine', 'F');
  code := public.change_group_code(g);
  if code !~ '^[0-9A-HJKMNP-TV-Z]{20}$' or public.group_code(g) <> code then raise exception 'groups: wrong code %', code; end if;
  perform public.set_group_points(g, true, 5, 1);
  perform public.refresh_group_points(6, 2);
  if public.share_group_book(g, 'f1000000-0000-0000-0000-0000000000f1') <> 1 then raise exception 'groups: one idea expected'; end if;
  perform ulm_test.expect_err(format($q$select public.share_group_book(%L, 'a1000000-0000-0000-0000-000000000001')$q$, g), '42501'); -- another person's book
  if not exists (select 1 from public.group_members where points = 6 and points_week = 2) or (select count(*) from public.group_books) <> 1 then raise exception 'groups: own rows not seen'; end if;
end $$;
commit;
-- the bin is written by the server's own code (a person's session may not set it directly)
update public.books set deleted_at = now() where id = 'f1000000-0000-0000-0000-0000000000f1';
do $$ begin if exists (select 1 from public.group_books where user_id = 'ffffffff-0000-0000-0000-00000000000f') then raise exception 'a book in the bin is still shared'; end if; end $$;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-00000000000f","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'ffffffff-0000-0000-0000-00000000000f', true);
do $$
declare g uuid;
begin
  select id into g from public.study_groups;
  perform public.unshare_group_book(g, 'f1000000-0000-0000-0000-0000000000f1');
  perform public.remove_group_member(g, 'aaaaaaaa-0000-0000-0000-00000000000a');
  perform public.leave_group(g);
  if exists (select id from public.study_groups) then raise exception 'groups: still there after leaving'; end if;
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  if exists (select id from public.study_groups) or exists (select 1 from public.group_members) or exists (select 1 from public.group_books) then raise exception 'a connector session sees a group'; end if;
  perform ulm_test.expect_err($q$select public.make_group('x', 'x')$q$, '42501');
  perform ulm_test.expect_err($q$select public.leave_group('ad000000-0000-0000-0000-000000000001')$q$, '42501');
end $$;
commit;
do $$ begin if (select count(*) from public.group_members where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') <> 1 or (select count(*) from public.group_books where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') <> 1 then raise exception 'groups: user A lost rows'; end if; end $$;
select public.purge_user_data('ffffffff-0000-0000-0000-00000000000f');

\echo == 5n. daily session length (file 20261203001300): the settings row a first session makes starts at 12 minutes, and the person's own number is kept
insert into auth.users (id, aud, role, email) values ('9b000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'minutes@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9b000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9b000000-0000-0000-0000-00000000000a', true);
do $$
declare n int;
begin
  perform public.start_session(current_date);
  select session_target_minutes into n from public.user_settings where user_id = auth.uid();
  if n is distinct from 12 then raise exception 'minutes: a new person starts at %, not 12', n; end if;
  update public.user_settings set session_target_minutes = 8 where user_id = auth.uid();
  perform public.start_session(current_date);
  select session_target_minutes into n from public.user_settings where user_id = auth.uid();
  if n is distinct from 8 then raise exception 'minutes: the person''s own 8 became %', n; end if;
end $$;
commit;
select public.purge_user_data('9b000000-0000-0000-0000-00000000000a');

\echo == 5o. seen ideas and opened features (file 20261203001500): a person marks only their own ideas and counts; a connector session and a signed-out caller can do nothing
insert into auth.users (id, aud, role, email) values ('9c000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'seen@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9c000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9c000000-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, status) values ('9c100000-0000-0000-0000-0000000000a1', 'Seen', 'ready');
insert into public.book_sections (id, book_id, title) values ('9c200000-0000-0000-0000-0000000000a1', '9c100000-0000-0000-0000-0000000000a1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('9c300000-0000-0000-0000-0000000000a1', '9c100000-0000-0000-0000-0000000000a1', '9c200000-0000-0000-0000-0000000000a1', 'chunk');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('9c400000-0000-0000-0000-0000000000a1', '9c100000-0000-0000-0000-0000000000a1', '9c200000-0000-0000-0000-0000000000a1', '9c300000-0000-0000-0000-0000000000a1', 'L', 'q');
do $$
declare other uuid;
begin
  if public.note_feed_seen(array['9c400000-0000-0000-0000-0000000000a1']::uuid[]) <> 1 or public.note_feed_seen(array['9c400000-0000-0000-0000-0000000000a1']::uuid[]) <> 1 then raise exception 'seen: own idea not marked'; end if;
  perform public.count_feature_open('feed', current_date);
  perform public.count_feature_open('feed', current_date);
  if (select opens from public.feature_opens where feature = 'feed') <> 2 or (select count(*) from public.feed_seen) <> 1 then raise exception 'seen: wrong rows'; end if;
  perform ulm_test.expect_err($q$select public.count_feature_open('anything', current_date)$q$, '23514');
  if public.note_feed_seen(array['a1000000-0000-0000-0000-000000000001', gen_random_uuid()]::uuid[]) <> 0 then raise exception 'seen: marked an idea that is not the person''s'; end if;
  perform ulm_test.expect_err($q$insert into public.feed_seen (user_id, lesson_id) values ('aaaaaaaa-0000-0000-0000-00000000000a', '9c400000-0000-0000-0000-0000000000a1')$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.feature_opens (user_id, feature, day) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'home', current_date)$q$, '42501');
  perform ulm_test.expect_err($q$update public.feed_seen set user_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$q$, '42501');
  perform ulm_test.expect_err($q$update public.feed_seen set lesson_id = lesson_id$q$, '42501'); -- only the time of a mark can be changed
  perform ulm_test.expect_err($q$update public.feature_opens set feature = 'home'$q$, '42501');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9c000000-0000-0000-0000-00000000000a","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', '9c000000-0000-0000-0000-00000000000a', true);
do $$
begin
  if exists (select 1 from public.feed_seen) or exists (select 1 from public.feature_opens) then raise exception 'seen: a connector session reads them'; end if;
  perform ulm_test.expect_err($q$select public.note_feed_seen(array['9c400000-0000-0000-0000-0000000000a1']::uuid[])$q$, '42501');
  perform ulm_test.expect_err($q$select public.count_feature_open('feed', current_date)$q$, '42501');
end $$;
commit;
begin;
set local role anon;
do $$
begin
  perform ulm_test.expect_err($q$select public.note_feed_seen(array[]::uuid[])$q$, '42501');
  perform ulm_test.expect_err($q$select public.count_feature_open('feed', current_date)$q$, '42501');
  perform ulm_test.expect_err($q$select 1 from public.feed_seen$q$, '42501');
  perform ulm_test.expect_err($q$select 1 from public.feature_opens$q$, '42501');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9c000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9c000000-0000-0000-0000-00000000000a', true);
do $$
begin
  perform public.delete_book('9c100000-0000-0000-0000-0000000000a1');
  if exists (select 1 from public.feed_seen) then raise exception 'seen: a mark outlived its idea'; end if;
end $$;
commit;
select public.purge_user_data('9c000000-0000-0000-0000-00000000000a');
do $$ begin if exists (select 1 from public.feature_opens where user_id = '9c000000-0000-0000-0000-00000000000a') then raise exception 'seen: counts outlived the account'; end if; end $$;
-- user A gets a row in both tables too, for the checks below
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  if public.note_feed_seen(array(select id from public.lessons where user_id = auth.uid() limit 2)) < 1 then raise exception 'seen: A has no idea to mark'; end if;
  perform public.count_feature_open('library', current_date);
end $$;
commit;

\echo == 5p. agree or clash across books (file 20261203001700): a person reads and writes only their own pairs, of two of their books; a connector session and a signed-out caller can do nothing
insert into auth.users (id, aud, role, email) values ('9d000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'pairs@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9d000000-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, status) values ('9d100000-0000-0000-0000-0000000000a1', 'One', 'ready'), ('9d100000-0000-0000-0000-0000000000a2', 'Two', 'ready');
insert into public.book_sections (id, book_id, title) values ('9d200000-0000-0000-0000-0000000000a1', '9d100000-0000-0000-0000-0000000000a1', 'S'), ('9d200000-0000-0000-0000-0000000000a2', '9d100000-0000-0000-0000-0000000000a2', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('9d300000-0000-0000-0000-0000000000a1', '9d100000-0000-0000-0000-0000000000a1', '9d200000-0000-0000-0000-0000000000a1', 'c'), ('9d300000-0000-0000-0000-0000000000a2', '9d100000-0000-0000-0000-0000000000a2', '9d200000-0000-0000-0000-0000000000a2', 'c');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values
  ('9d400000-0000-0000-0000-0000000000a1', '9d100000-0000-0000-0000-0000000000a1', '9d200000-0000-0000-0000-0000000000a1', '9d300000-0000-0000-0000-0000000000a1', 'L1', 'q'),
  ('9d400000-0000-0000-0000-0000000000a2', '9d100000-0000-0000-0000-0000000000a2', '9d200000-0000-0000-0000-0000000000a2', '9d300000-0000-0000-0000-0000000000a2', 'L2', 'q'),
  ('9d400000-0000-0000-0000-0000000000a3', '9d100000-0000-0000-0000-0000000000a1', '9d200000-0000-0000-0000-0000000000a1', '9d300000-0000-0000-0000-0000000000a1', 'L3', 'q');
commit;
update public.lessons set status = 'active' where user_id = '9d000000-0000-0000-0000-00000000000a';
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9d000000-0000-0000-0000-00000000000a', true);
do $$
declare
  row_ jsonb := jsonb_build_object('lesson_a', '9d400000-0000-0000-0000-0000000000a1', 'lesson_b', '9d400000-0000-0000-0000-0000000000a2', 'verdict', 'disagree', 'reason_a', 'one', 'reason_b', 'two', 'print_a', repeat('a', 64), 'print_b', repeat('b', 64));
begin
  if public.claim_pair_search('9d500000-0000-0000-0000-000000000001') <> 'claimed' or public.claim_pair_search('9d500000-0000-0000-0000-000000000002') <> 'busy' then raise exception 'pairs: claim'; end if;
  if public.save_pair_comparisons('9d500000-0000-0000-0000-000000000002', jsonb_build_array(row_)) <> 'lost' then raise exception 'pairs: saved without the claim'; end if;
  if public.save_pair_comparisons('9d500000-0000-0000-0000-000000000001', jsonb_build_array(row_ || jsonb_build_object('lesson_b', '9d400000-0000-0000-0000-0000000000a3'))) <> 'changed' then raise exception 'pairs: two ideas of one book were saved'; end if;
  if public.save_pair_comparisons('9d500000-0000-0000-0000-000000000001', jsonb_build_array(row_ || jsonb_build_object('lesson_b', 'a1000000-0000-0000-0000-000000000001'))) <> 'changed' then raise exception 'pairs: another person''s idea was saved'; end if;
  if exists (select 1 from public.pair_comparisons) then raise exception 'pairs: a refused answer left rows'; end if;
  if public.save_pair_comparisons('9d500000-0000-0000-0000-000000000001', jsonb_build_array(row_)) <> 'saved' then raise exception 'pairs: not saved'; end if;
  if (select count(*) from public.pair_comparisons) <> 1 then raise exception 'pairs: saved, but no row'; end if;
  if public.claim_pair_search('9d500000-0000-0000-0000-000000000003') <> 'claimed' then raise exception 'pairs: the claim stayed after saving'; end if;
  perform public.release_pair_search('9d500000-0000-0000-0000-000000000003');
  perform ulm_test.expect_err($q$insert into public.pair_comparisons (user_id, lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b) values ('aaaaaaaa-0000-0000-0000-00000000000a', '9d400000-0000-0000-0000-0000000000a2', '9d400000-0000-0000-0000-0000000000a3', 'agree', 'x', 'y', repeat('a', 64), repeat('b', 64))$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.pair_comparisons (user_id, lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b) values ('9d000000-0000-0000-0000-00000000000a', '9d400000-0000-0000-0000-0000000000a3', 'a1000000-0000-0000-0000-000000000001', 'agree', 'x', 'y', repeat('a', 64), repeat('b', 64))$q$, '23503');
  perform ulm_test.expect_err($q$update public.pair_comparisons set user_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$q$, '42501');
  perform ulm_test.expect_err($q$update public.pair_comparisons set lesson_b = '9d400000-0000-0000-0000-0000000000a3'$q$, '42501');
  perform ulm_test.expect_err($q$update public.pair_comparisons set verdict = 'maybe'$q$, '23514');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare n bigint;
begin
  if exists (select 1 from public.pair_comparisons where user_id <> auth.uid()) or exists (select 1 from public.pair_searches where user_id <> auth.uid()) then raise exception 'pairs: another person reads them'; end if;
  update public.pair_comparisons set verdict = 'agree' where user_id = '9d000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count; if n <> 0 then raise exception 'pairs: another person changes them'; end if;
  delete from public.pair_comparisons where user_id = '9d000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count; if n <> 0 then raise exception 'pairs: another person removes them'; end if;
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000000-0000-0000-0000-00000000000a","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', '9d000000-0000-0000-0000-00000000000a', true);
do $$
declare n bigint;
begin
  if exists (select 1 from public.pair_comparisons) or exists (select 1 from public.pair_searches) then raise exception 'pairs: a connector session reads them'; end if;
  delete from public.pair_comparisons;
  get diagnostics n = row_count; if n <> 0 then raise exception 'pairs: a connector session removes them'; end if;
  perform ulm_test.expect_err($q$select public.claim_pair_search('9d500000-0000-0000-0000-000000000004')$q$, '42501');
end $$;
commit;
begin;
set local role anon;
do $$
begin
  perform ulm_test.expect_err($q$select public.claim_pair_search('9d500000-0000-0000-0000-000000000004')$q$, '42501');
  perform ulm_test.expect_err($q$select public.save_pair_comparisons('9d500000-0000-0000-0000-000000000004', '[]'::jsonb)$q$, '42501');
  perform ulm_test.expect_err($q$select public.release_pair_search('9d500000-0000-0000-0000-000000000004')$q$, '42501');
  perform ulm_test.expect_err($q$select 1 from public.pair_comparisons$q$, '42501');
  perform ulm_test.expect_err($q$select 1 from public.pair_searches$q$, '42501');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9d000000-0000-0000-0000-00000000000a', true);
do $$
begin
  if (select count(*) from public.pair_comparisons) <> 1 then raise exception 'pairs: the row is gone before the book'; end if;
  perform public.delete_book('9d100000-0000-0000-0000-0000000000a2');
  if exists (select 1 from public.pair_comparisons) then raise exception 'pairs: an answer outlived its idea'; end if;
end $$;
commit;
-- the other end of a pair too
insert into public.pair_comparisons (user_id, lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b) values ('9d000000-0000-0000-0000-00000000000a', '9d400000-0000-0000-0000-0000000000a1', '9d400000-0000-0000-0000-0000000000a3', 'agree', 'x', 'y', repeat('a', 64), repeat('b', 64));
delete from public.lessons where id = '9d400000-0000-0000-0000-0000000000a1';
do $$ begin if exists (select 1 from public.pair_comparisons where user_id = '9d000000-0000-0000-0000-00000000000a') then raise exception 'pairs: an answer outlived its first idea'; end if; end $$;
select public.purge_user_data('9d000000-0000-0000-0000-00000000000a');
do $$ begin if exists (select 1 from public.pair_searches where user_id = '9d000000-0000-0000-0000-00000000000a') then raise exception 'pairs: outlived the account'; end if; end $$;
-- user A gets a row in both tables too, for the checks below
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare one uuid; two uuid;
begin
  select least(x.id, y.id), greatest(x.id, y.id) into one, two from public.lessons x join public.lessons y on y.id <> x.id where x.user_id = auth.uid() and y.user_id = auth.uid() limit 1;
  insert into public.pair_comparisons (user_id, lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b) values (auth.uid(), one, two, 'agree', 'x', 'y', repeat('a', 64), repeat('b', 64));
  insert into public.pair_searches (user_id) values (auth.uid());
end $$;
commit;

\echo == 5q. how sure, in a final test (file 20261203001600): the answer keeps what was said; the earlier form still works and keeps nothing; a connector session and a signed-out caller can do neither
insert into auth.users (id, aud, role, email) values ('9e000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'test-sure@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9e000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '9e000000-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, status) values ('9e100000-0000-0000-0000-0000000000a1', 'Book for how sure', 'ready');
insert into public.book_sections (id, book_id, title) values ('9e200000-0000-0000-0000-0000000000a1', '9e100000-0000-0000-0000-0000000000a1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('9e300000-0000-0000-0000-0000000000a1', '9e100000-0000-0000-0000-0000000000a1', '9e200000-0000-0000-0000-0000000000a1', 'chunk');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote)
  select ('9e400000-0000-0000-0000-0000000000a' || g)::uuid, '9e100000-0000-0000-0000-0000000000a1', '9e200000-0000-0000-0000-0000000000a1', '9e300000-0000-0000-0000-0000000000a1', 'F' || g, 'q' from generate_series(1, 3) g;
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer)
  select ('9e500000-0000-0000-0000-0000000000a' || g)::uuid, ('9e400000-0000-0000-0000-0000000000a' || g)::uuid, '9e100000-0000-0000-0000-0000000000a1', 'free_recall', 'Q?', 'A.' from generate_series(1, 3) g;
insert into public.card_states (card_id) select ('9e500000-0000-0000-0000-0000000000a' || g)::uuid from generate_series(1, 3) g;
update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 1, learning_steps = 0, last_rating = 3, last_review_at = now() - interval '2 days', due_at = now() + interval '1 day'
  where book_id = '9e100000-0000-0000-0000-0000000000a1';
do $$
declare
  t uuid;
  c uuid;
  d uuid;
  st jsonb := jsonb_build_object('reps', 2, 'stability', 6, 'difficulty', 5, 'due_at', now() + interval '3 days', 'state', 'review', 'learning_steps', 0);
begin
  t := public.start_book_test('9e100000-0000-0000-0000-0000000000a1');
  select card_id into c from public.book_test_questions where test_id = t order by position limit 1;
  select card_id into d from public.book_test_questions where test_id = t order by position offset 1 limit 1;
  if public.answer_book_test(t, c, 1::smallint, 1000, 'mine', st, 'sure'::public.confidence_level)->>'status' <> 'recorded' then raise exception 'how sure: answer not recorded'; end if;
  if public.answer_book_test(t, c, 3::smallint, 1000, 'mine', st, 'guessing'::public.confidence_level)->>'status' <> 'already' then raise exception 'how sure: an answer counted twice'; end if;
  if (select confidence::text from public.reviews where card_id = c) <> 'sure' then raise exception 'how sure: what was said was not saved'; end if;
  if public.answer_book_test(t, d, 3::smallint, 1000, 'mine', st)->>'status' <> 'recorded' then raise exception 'how sure: the earlier form no longer works'; end if;
  if (select count(*) from public.reviews where card_id = d and confidence is null) <> 1 then raise exception 'how sure: the earlier form saved something as said'; end if;
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9e000000-0000-0000-0000-00000000000a","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', '9e000000-0000-0000-0000-00000000000a', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.answer_book_test(gen_random_uuid(), gen_random_uuid(), 3::smallint, 1, '', '{}'::jsonb, 'sure'::public.confidence_level)$q$, '42501');
  perform ulm_test.expect_err($q$select public.answer_book_test(gen_random_uuid(), gen_random_uuid(), 3::smallint, 1, '', '{}'::jsonb)$q$, '42501');
end $$;
commit;
begin;
set local role anon;
do $$
begin
  perform ulm_test.expect_err($q$select public.answer_book_test(gen_random_uuid(), gen_random_uuid(), 3::smallint, 1, '', '{}'::jsonb, 'sure'::public.confidence_level)$q$, '42501');
  perform ulm_test.expect_err($q$select public.answer_book_test(gen_random_uuid(), gen_random_uuid(), 3::smallint, 1, '', '{}'::jsonb)$q$, '42501');
end $$;
commit;
select public.purge_user_data('9e000000-0000-0000-0000-00000000000a');

\echo == 5r. an idea's example (file 20261203001800): a column of the lesson, under the lesson's own rules; empty and too long are refused
insert into auth.users (id, aud, role, email) values ('5e000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'example@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5e000000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '5e000000-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, status) values ('5e100000-0000-0000-0000-0000000000a1', 'E', 'ready');
insert into public.book_sections (id, book_id, title) values ('5e200000-0000-0000-0000-0000000000a1', '5e100000-0000-0000-0000-0000000000a1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('5e300000-0000-0000-0000-0000000000a1', '5e100000-0000-0000-0000-0000000000a1', '5e200000-0000-0000-0000-0000000000a1', 'c');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('5e400000-0000-0000-0000-0000000000a1', '5e100000-0000-0000-0000-0000000000a1', '5e200000-0000-0000-0000-0000000000a1', '5e300000-0000-0000-0000-0000000000a1', 'L', 'q');
do $$
begin
  if (select ai_example from public.lessons where id = '5e400000-0000-0000-0000-0000000000a1') is not null then raise exception 'example: not empty at first'; end if;
  update public.lessons set ai_example = 'A baker writes it down.' where id = '5e400000-0000-0000-0000-0000000000a1';
  perform ulm_test.expect_err($q$update public.lessons set ai_example = '   ' where id = '5e400000-0000-0000-0000-0000000000a1'$q$, '23514');
  perform ulm_test.expect_err($q$update public.lessons set ai_example = repeat('x', 401) where id = '5e400000-0000-0000-0000-0000000000a1'$q$, '23514');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare n bigint;
begin
  if exists (select 1 from public.lessons where id = '5e400000-0000-0000-0000-0000000000a1') then raise exception 'example: another person reads the lesson'; end if;
  update public.lessons set ai_example = 'changed' where id = '5e400000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count; if n <> 0 then raise exception 'example: another person changes it'; end if;
end $$;
commit;
select public.purge_user_data('5e000000-0000-0000-0000-00000000000a');
do $$ begin if exists (select 1 from public.lessons where id = '5e400000-0000-0000-0000-0000000000a1') then raise exception 'example: outlived the account'; end if; end $$;

\echo == 5s. a rating given without internet (file 20261203001900): saved once, as a review at the time it was practised; never over a newer one; not for another person, a connector or a signed-out caller
insert into auth.users (id, aud, role, email) values ('0f900000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'offline@ulm.test');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0f900000-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '0f900000-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, status) values ('0f910000-0000-0000-0000-0000000000a1', 'Offline', 'ready');
insert into public.book_sections (id, book_id, title) values ('0f920000-0000-0000-0000-0000000000a1', '0f910000-0000-0000-0000-0000000000a1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('0f930000-0000-0000-0000-0000000000a1', '0f910000-0000-0000-0000-0000000000a1', '0f920000-0000-0000-0000-0000000000a1', 'c');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('0f940000-0000-0000-0000-0000000000a1', '0f910000-0000-0000-0000-0000000000a1', '0f920000-0000-0000-0000-0000000000a1', '0f930000-0000-0000-0000-0000000000a1', 'L', 'q');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('0f950000-0000-0000-0000-0000000000a1', '0f940000-0000-0000-0000-0000000000a1', '0f910000-0000-0000-0000-0000000000a1', 'free_recall', 'Q?', 'A.');
insert into public.card_states (card_id) values ('0f950000-0000-0000-0000-0000000000a1');
update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 1, learning_steps = 0, last_rating = 3, last_review_at = now() - interval '3 days', due_at = now() - interval '1 day' where card_id = '0f950000-0000-0000-0000-0000000000a1';
do $$
declare
  c constant uuid := '0f950000-0000-0000-0000-0000000000a1';
  p constant uuid := '0f960000-0000-0000-0000-0000000000a1';
  st jsonb := jsonb_build_object('reps', 2, 'stability', 6, 'difficulty', 5, 'due_at', now() + interval '3 days', 'state', 'review', 'learning_steps', 0);
begin
  if public.submit_offline_review(gen_random_uuid(), c, 3::smallint, 100, now() + interval '1 minute', st) <> 'bad_time' then raise exception 'offline: a time in the future was taken'; end if;
  if public.submit_offline_review(gen_random_uuid(), c, 3::smallint, 100, now() - interval '32 days', st) <> 'bad_time' then raise exception 'offline: a time too long ago was taken'; end if;
  if public.submit_offline_review(gen_random_uuid(), c, 3::smallint, 100, now() - interval '4 days', st) <> 'reviewed_since' then raise exception 'offline: a newer review was written over'; end if;
  perform ulm_test.expect_err(format($q$select public.submit_offline_review(gen_random_uuid(), %L, 3::smallint, 100, now() - interval '1 day', %L::jsonb)$q$, c, st || '{"reps":9}'), 'P0001');
  if public.submit_offline_review(p, c, 3::smallint, 100, now() - interval '1 day', st) <> 'saved' then raise exception 'offline: not saved'; end if;
  if public.submit_offline_review(p, c, 1::smallint, 100, now() - interval '1 hour', st || '{"reps":3}') <> 'already' then raise exception 'offline: saved twice'; end if;
  if (select count(*) from public.reviews r join public.card_states s on s.card_id = r.card_id where r.card_id = c and r.practice_id = p and r.reviewed_at = s.last_review_at and r.reviewed_at < now() - interval '23 hours' and s.reps = 2) <> 1 then
    raise exception 'offline: not one review at the time it was practised';
  end if;
  perform ulm_test.expect_err(format($q$insert into public.reviews (card_id, rating, state_after, learning_steps_after, request_retention, practice_id) values (%L, 3, 'review', 0, 0.9, %L)$q$, c, p), '23505');
end $$;
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0f900000-0000-0000-0000-00000000000a","role":"authenticated","ulm_connector":true}', true), set_config('request.jwt.claim.sub', '0f900000-0000-0000-0000-00000000000a', true);
select ulm_test.expect_err($q$select public.submit_offline_review(gen_random_uuid(), '0f950000-0000-0000-0000-0000000000a1', 3::smallint, 1, now() - interval '1 hour', '{}'::jsonb)$q$, '42501');
commit;
begin;
set local role anon;
select ulm_test.expect_err($q$select public.submit_offline_review(gen_random_uuid(), '0f950000-0000-0000-0000-0000000000a1', 3::smallint, 1, now() - interval '1 hour', '{}'::jsonb)$q$, '42501');
commit;
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  if public.submit_offline_review(gen_random_uuid(), '0f950000-0000-0000-0000-0000000000a1', 3::smallint, 1, now() - interval '1 hour', '{}'::jsonb) <> 'gone' then raise exception 'offline: another person''s card answered for'; end if;
end $$;
commit;
select public.purge_user_data('0f900000-0000-0000-0000-00000000000a');
do $$ begin if exists (select 1 from public.reviews where user_id = '0f900000-0000-0000-0000-00000000000a') then raise exception 'offline: a review outlived the account'; end if; end $$;

\echo == 5c. user A has at least one row in EVERY table that has a user_id (an empty table would prove nothing)
do $$
declare r record; n bigint;
begin
  for r in select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
           where ns.nspname = 'public' and c.relkind = 'r'
             and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'user_id') loop
    execute format('select count(*) from public.%I where user_id = %L', r.relname, 'aaaaaaaa-0000-0000-0000-00000000000a') into n;
    if n = 0 then raise exception 'test gap: user A has no row in %', r.relname; end if;
  end loop;
end $$;

\echo == 5g. the "cards are due" timer (third migration, 20261202000200_due_card_timer.sql)
-- It exists, hard-codes no address or secret, calls /api/notifications/due, and posts only when the vault has app_url + cron_secret AND somebody has a device.
do $$
declare c text; n int; before_n bigint; after_n bigint;
begin
  select count(*) into n from cron.job where jobname = 'ulm-due-cards-every-15min' and schedule = '*/15 * * * *';
  if n <> 1 then raise exception 'due-card timer missing or not every 15 minutes'; end if;
  select command into c from cron.job where jobname = 'ulm-due-cards-every-15min';
  if c not like '%/api/notifications/due%' then raise exception 'due-card timer does not call /api/notifications/due'; end if;
  if c like '%http://%' or c like '%https://%' then raise exception 'due-card timer hard-codes an address'; end if;
  if c not like '%''cron_secret''%' or c not like '%''app_url''%' then raise exception 'due-card timer does not read both vault secrets'; end if;
  if c not like '%Bearer%' then raise exception 'due-card timer sends no bearer secret'; end if;
  -- (a) nothing configured: nothing posted
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into before_n;
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <> before_n then raise exception 'due-card timer posted with no secrets configured'; end if;
  -- (b) both secrets but nobody has a device: nothing posted
  perform vault.create_secret('http://127.0.0.1:1', 'app_url');
  perform vault.create_secret('test-only-cron-secret', 'cron_secret');
  delete from public.push_subscriptions;
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <> before_n then raise exception 'due-card timer posted with nobody subscribed'; end if;
  -- (c) only the app address, no cron secret: nothing posted even with a device
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'https://push.example.net/timer-test', repeat('B', 87), repeat('a', 22));
  delete from vault.secrets where name = 'cron_secret';
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <> before_n then raise exception 'due-card timer posted without the cron secret'; end if;
  -- (d) both secrets and a device: one post
  perform vault.create_secret('test-only-cron-secret', 'cron_secret');
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <= before_n then raise exception 'due-card timer did not post with both secrets and a device'; end if;
  -- (e) the cron secret and a device but no app address: nothing posted (and no error)
  delete from vault.secrets where name = 'app_url';
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into before_n;
  execute c;
  select (select count(*) from net.http_request_queue) + (select count(*) from net._http_response) into after_n;
  if after_n <> before_n then raise exception 'due-card timer posted without the app address'; end if;
  delete from vault.secrets where name in ('app_url', 'cron_secret');
  delete from public.push_subscriptions where endpoint = 'https://push.example.net/timer-test';
end $$;

-- 5g (f to j): at most 10 notification devices per person, a DATABASE rule (trigger push_subscriptions_device_limit in the third migration).
-- (Two saves at the same moment are checked by scripts/device-limit-parallel.sh: one session cannot show a race.)
do $$
declare
  a constant uuid := 'aaaaaaaa-0000-0000-0000-00000000000a';
  b constant uuid := 'bbbbbbbb-0000-0000-0000-00000000000b';
  i int; n bigint; m bigint;
begin
  delete from public.push_subscriptions where user_id in (a, b);
  -- (f) ten devices fit; the eleventh is refused with the limit error (sqlstate 53400), and nothing is stored for it
  for i in 1..10 loop
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values (a, 'https://push.example.net/cap-' || i, repeat('B', 87), repeat('a', 22));
  end loop;
  begin
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values (a, 'https://push.example.net/cap-11', repeat('B', 87), repeat('a', 22));
    raise exception 'an eleventh device of one person was accepted';
  exception when sqlstate '53400' then null;
  end;
  select count(*) into n from public.push_subscriptions where user_id = a;
  if n <> 10 then raise exception 'person A has % devices after the refused eleventh (wanted 10)', n; end if;
  -- (g) the limit is per person: someone else can still add a device
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values (b, 'https://push.example.net/cap-b-1', repeat('B', 87), repeat('a', 22));
  -- (h) a device the person already has can refresh its keys while they are at the limit (also when the update names the owner column, which fires the trigger)
  update public.push_subscriptions set user_id = a, p256dh = repeat('C', 87), auth_key = repeat('d', 22) where user_id = a and endpoint = 'https://push.example.net/cap-1';
  get diagnostics m = row_count;
  if m <> 1 then raise exception 'refreshing the keys of an existing device at the limit changed % rows (wanted 1)', m; end if;
  -- (i) a device cannot be handed over to a person who is already at the limit
  begin
    update public.push_subscriptions set user_id = a where endpoint = 'https://push.example.net/cap-b-1';
    raise exception 'a device was moved to a person who is at the limit';
  exception when sqlstate '53400' then null;
  end;
  -- (j) turning a device off frees a place
  delete from public.push_subscriptions where user_id = a and endpoint = 'https://push.example.net/cap-10';
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values (a, 'https://push.example.net/cap-11', repeat('B', 87), repeat('a', 22));
  -- the trigger function is closed to every role (a trigger needs no caller)
  if has_function_privilege('anon', 'public.push_subscriptions_device_limit()', 'execute')
     or has_function_privilege('authenticated', 'public.push_subscriptions_device_limit()', 'execute')
     or has_function_privilege('service_role', 'public.push_subscriptions_device_limit()', 'execute') then
    raise exception 'push_subscriptions_device_limit() can be called by a client role';
  end if;
  delete from public.push_subscriptions where endpoint like 'https://push.example.net/cap-%';
end $$;
-- (k) the same limit holds for a signed-in person through row security: the error is the limit's, not a permission error
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare i int;
begin
  for i in 1..10 loop
    insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('https://push.example.net/cap-' || i, repeat('B', 87), repeat('a', 22));
  end loop;
  perform ulm_test.expect_err($q$insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('https://push.example.net/cap-11', repeat('B', 87), repeat('a', 22))$q$, '53400');
end $$;
rollback;

\echo == 6. user B sees and changes nothing of user A (every table)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
do $$
declare r record; n bigint; m bigint; total_a bigint := 0; forged_owner uuid;
begin
  for r in select c.relname, exists (select 1 from information_schema.columns k where k.table_schema='public' and k.table_name=c.relname and k.column_name='user_id') has_uid
           from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and c.relkind='r' loop
    if r.has_uid then
      -- B cannot UPDATE A's rows: RLS hides them (0 rows), or B has no UPDATE right at all (42501). Nothing else is accepted: a trigger raising would hide an open policy.
      begin
        execute format('update public.%I set user_id = user_id where user_id = %L', r.relname, 'aaaaaaaa-0000-0000-0000-00000000000a');
        get diagnostics m = row_count;
        if m <> 0 then raise exception 'B updated % rows of A in %', m, r.relname; end if;
      exception when insufficient_privilege then null;   -- the only error that counts as blocked is 42501 (no right at all); any other error is a failure
      end;
      begin
        execute format('select count(*) from public.%I', r.relname) into n;
      exception when insufficient_privilege then n := 0; end;
      if n <> 0 then raise exception 'B can read % rows of A in %', n, r.relname; end if;
      -- B cannot update or delete A's rows (RLS filters them; sqlstate 42501 also counts as blocked)
      begin
        execute format('delete from public.%I where user_id = %L', r.relname, 'aaaaaaaa-0000-0000-0000-00000000000a');
        get diagnostics m = row_count;
        if m <> 0 then raise exception 'B deleted % rows of A in %', m, r.relname; end if;
      exception when insufficient_privilege then null;   -- the only error that counts as blocked is 42501 (no right at all); any other error is a failure
      end;
    end if;
  end loop;
  -- B cannot hand its own rows to A
  insert into public.books (title) values ('B own book');
  insert into public.profiles (user_id, display_name) values (auth.uid(), 'B');
  insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('https://push.invalid/b', 'p', 'k');
  insert into public.user_api_keys (user_id, provider, encrypted_key, key_last4) values (auth.uid(), 'openai', 'ciphertext', 'wxyz');
  -- B deleting API keys BY PROVIDER ONLY (no owner filter in the statement, as a buggy action might send it) touches only B's own key: row
  -- security adds the owner filter; A's key is checked again in section 8
  delete from public.user_api_keys where provider = 'openai';
  get diagnostics m = row_count;
  if m <> 1 then raise exception 'B deleted % API key rows by provider only (wanted only its own 1)', m; end if;
  insert into public.user_api_keys (user_id, provider, encrypted_key, key_last4) values (auth.uid(), 'openai', 'ciphertext', 'wxyz');   -- put B's key back for the checks below
  perform ulm_test.expect_err($q$update public.books set user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' where user_id = auth.uid()$q$, '42501');
  perform ulm_test.expect_err($q$update public.profiles set user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' where user_id = auth.uid()$q$, '42501');
  perform ulm_test.expect_err($q$update public.push_subscriptions set user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' where user_id = auth.uid()$q$, '42501');
  perform ulm_test.expect_err($q$update public.user_api_keys set user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' where user_id = auth.uid()$q$, '42501');
  -- B cannot create rows for A
  perform ulm_test.expect_err($q$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'https://x.invalid', 'p', 'k')$q$, '42501'); -- B inserted a row for A
  -- the owner column is overwritten with the caller: a forged user_id still lands on B, never on A
  insert into public.books (user_id, title) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'forged') returning user_id into forged_owner;
  if forged_owner <> auth.uid() then raise exception 'B created a book owned by %', forged_owner; end if;
  -- B cannot grade A's card, nor attach to A's session/book/lesson
  perform ulm_test.expect_msg($q$select public.submit_review('a5000000-0000-0000-0000-000000000002', null, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 1, 'stability', 1, 'due_at', now() + interval '1 day', 'state', 'learning', 'learning_steps', 0))$q$, 'submit_review: no card_states row for card a5000000-0000-0000-0000-000000000002 / user bbbbbbbb-0000-0000-0000-00000000000b'); -- B graded A card
  perform ulm_test.expect_err($q$insert into public.cards (lesson_id, book_id, prompt_type, prompt, answer) values ('a4000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'cloze', 'x', 'y')$q$, '%set_user_id_from_book: book % not found%'); -- B added a card to A lesson
  if public.book_is_deleted('a1000000-0000-0000-0000-000000000001') is not null then raise exception 'B learned about A book via book_is_deleted'; end if;
  if public.book_is_deleted('a1000000-0000-0000-0000-0000000000ff') is not null then raise exception 'book_is_deleted on a missing id'; end if;
  perform ulm_test.expect_err($q$select public.delete_book('a1000000-0000-0000-0000-000000000001')$q$, '%not found for caller%'); -- B deleted A book
  perform ulm_test.expect_err($q$select public.complete_session(current_setting('ulm.sess_a')::uuid)$q$, '%not found for caller%'); -- B completed A session
  if (select count(*) from public.get_session_queue(10,10)) <> 0 then raise exception 'B sees A in the queue'; end if;
  if (select count(*) from public.match_source_chunks(array_fill(0::real, array[384])::vector, 'm', 5)) <> 0 then raise exception 'B search sees A chunks'; end if;
  if (select count(*) from public.claim_agent_jobs('self_mastery.teach_back_grade', 5, null, null)) <> 0 then raise exception 'B claimed A job'; end if;
  -- storage: B sees only B's folder; cannot touch A's
  if (select count(*) from storage.objects where bucket_id = 'books' and name like 'aaaaaaaa%') <> 0 then raise exception 'B sees A storage'; end if;
  if (select count(*) from storage.objects where bucket_id = 'books' and name like 'bbbbbbbb%') <> 1 then raise exception 'B cannot see own storage'; end if;
  perform ulm_test.expect_err($q$insert into storage.objects (bucket_id, name) values ('books', 'aaaaaaaa-0000-0000-0000-00000000000a/evil.pdf')$q$, '42501'); -- B wrote into A folder
end $$;
commit;

\echo == 7. anonymous sees nothing
begin;
set local role anon;
do $$
declare r record; n int := 0;
begin
  for r in select relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and c.relkind='r' loop
    begin execute format('select count(*) from public.%I', r.relname); raise exception 'anon could read %', r.relname;
    exception when insufficient_privilege then n := n + 1; end;
  end loop;
  begin perform public.start_session(current_date); raise exception 'anon ran start_session';
  exception when insufficient_privilege then null; end;
  begin perform public.get_vault_secrets(array['x']); raise exception 'anon ran get_vault_secrets';
  exception when insufficient_privilege then null; end;
  raise notice 'anon blocked on % tables', n;
end $$;
commit;

\echo == 8. A still sees own data; deletes
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare r jsonb;
begin
  if (select count(*) from public.books) <> 1 or (select count(*) from public.reviews) <> 1 then raise exception 'A lost data'; end if;
  if (select count(*) from public.user_api_keys where provider = 'openai') <> 1 then raise exception 'A lost an API key (B deleted it by provider only?)'; end if;
  -- a book with reviews is soft-deleted (history kept) and then invisible
  if public.book_is_deleted('a1000000-0000-0000-0000-000000000001') is distinct from false then raise exception 'book_is_deleted should be false for a live own book'; end if;
  r := public.delete_book('a1000000-0000-0000-0000-000000000001');
  if (r->>'hard_deleted')::boolean then raise exception 'book with reviews hard-deleted'; end if;
  if public.book_is_deleted('a1000000-0000-0000-0000-000000000001') is distinct from true then raise exception 'book_is_deleted should be true for a soft-deleted own book'; end if;
  perform ulm_test.expect_msg($q$select public.submit_review('a5000000-0000-0000-0000-000000000001', null, 3::smallint, 1, null, null, null, jsonb_build_object('reps', 2, 'stability', 1, 'due_at', now() + interval '2 day', 'state', 'review', 'learning_steps', 0))$q$, 'submit_review: book for card a5000000-0000-0000-0000-000000000001 has been deleted');
  if (select count(*) from public.books) <> 0 then raise exception 'soft-deleted book still visible'; end if;
  if (select count(*) from public.get_session_queue(10,10)) <> 0 then raise exception 'deleted book still queued'; end if;
  perform public.restore_book('a1000000-0000-0000-0000-000000000001');
  if (select count(*) from public.books) <> 1 then raise exception 'restore failed'; end if;
  -- a book with no reviews is removed for real, and everything under it goes
  insert into public.books (id, title) values ('a1000000-0000-0000-0000-000000000009', 'Empty');
  insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-000000000009', 'a1000000-0000-0000-0000-000000000009', 'S');
  insert into public.source_chunks (id, book_id, section_id, text) values ('a3000000-0000-0000-0000-000000000009', 'a1000000-0000-0000-0000-000000000009', 'a2000000-0000-0000-0000-000000000009', 't');
  insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-000000000009', 'a1000000-0000-0000-0000-000000000009', 'a2000000-0000-0000-0000-000000000009', 'a3000000-0000-0000-0000-000000000009', 'L', 'q');
  -- deleting a section / chunk with children only clears that one column (not user_id)
  delete from public.book_sections where id = 'a2000000-0000-0000-0000-000000000009';
  if (select section_id from public.lessons where id = 'a4000000-0000-0000-0000-000000000009') is not null then raise exception 'section_id not nulled'; end if;
  delete from public.source_chunks where id = 'a3000000-0000-0000-0000-000000000009';
  if (select source_chunk_id from public.lessons where id = 'a4000000-0000-0000-0000-000000000009') is not null then raise exception 'source_chunk_id not nulled'; end if;
  r := public.delete_book('a1000000-0000-0000-0000-000000000009');
  if not (r->>'hard_deleted')::boolean then raise exception 'empty book not hard-deleted'; end if;
  if exists (select 1 from public.lessons where id = 'a4000000-0000-0000-0000-000000000009') then raise exception 'lesson survived book delete'; end if;
end $$;
commit;

\echo == 8b. deleting a book: any study history hides it (nothing lost), no history removes it; file size bound; ingestion jobs a person may only add (queued) and read
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare r jsonb; n bigint;
begin
  -- (a) an adopted lesson (promotion + verdict) but NO reviews: the book is hidden, not removed (removing it fails on the append-only verdict log)
  insert into public.books (id, title) values ('a1000000-0000-0000-0000-0000000000b1', 'History: adopted lesson');
  insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-0000000000b1', 'a1000000-0000-0000-0000-0000000000b1', 'S');
  insert into public.source_chunks (id, book_id, section_id, text) values ('a3000000-0000-0000-0000-0000000000b1', 'a1000000-0000-0000-0000-0000000000b1', 'a2000000-0000-0000-0000-0000000000b1', 't');
  insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-0000000000b1', 'a1000000-0000-0000-0000-0000000000b1', 'a2000000-0000-0000-0000-0000000000b1', 'a3000000-0000-0000-0000-0000000000b1', 'L', 'q');
  insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('a6000000-0000-0000-0000-0000000000b1', 'a4000000-0000-0000-0000-0000000000b1', 'Do it');
  insert into public.lesson_verdicts (promotion_id, verdict) values ('a6000000-0000-0000-0000-0000000000b1', 'adopted');
  r := public.delete_book('a1000000-0000-0000-0000-0000000000b1');
  if (r->>'hard_deleted')::boolean then raise exception 'a book with an adopted lesson was removed for good'; end if;
  if (r->>'review_count')::int <> 0 then raise exception 'test setup: this book was meant to have no reviews'; end if;
  if public.book_is_deleted('a1000000-0000-0000-0000-0000000000b1') is distinct from true then raise exception 'the book is not hidden'; end if;
  if (select count(*) from public.lesson_promotions where id = 'a6000000-0000-0000-0000-0000000000b1') <> 1
     or (select count(*) from public.lesson_verdicts where promotion_id = 'a6000000-0000-0000-0000-0000000000b1') <> 1 then
    raise exception 'the promotion or its verdict was lost';
  end if;
  perform public.restore_book('a1000000-0000-0000-0000-0000000000b1');
  if (select count(*) from public.books where id = 'a1000000-0000-0000-0000-0000000000b1') <> 1 then raise exception 'restore failed'; end if;

  -- (b) a self-explanation only (no reviews, no promotion): hidden too
  insert into public.books (id, title) values ('a1000000-0000-0000-0000-0000000000b2', 'History: self-explanation');
  insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-0000000000b2', 'a1000000-0000-0000-0000-0000000000b2', 'S');
  insert into public.source_chunks (id, book_id, section_id, text) values ('a3000000-0000-0000-0000-0000000000b2', 'a1000000-0000-0000-0000-0000000000b2', 'a2000000-0000-0000-0000-0000000000b2', 't');
  insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-0000000000b2', 'a1000000-0000-0000-0000-0000000000b2', 'a2000000-0000-0000-0000-0000000000b2', 'a3000000-0000-0000-0000-0000000000b2', 'L', 'q');
  insert into public.self_explanations (user_id, lesson_id, prompt) values (auth.uid(), 'a4000000-0000-0000-0000-0000000000b2', 'explain it');
  r := public.delete_book('a1000000-0000-0000-0000-0000000000b2');
  if (r->>'hard_deleted')::boolean then raise exception 'a book with a self-explanation was removed for good'; end if;
  if (select count(*) from public.self_explanations where lesson_id = 'a4000000-0000-0000-0000-0000000000b2') <> 1 then raise exception 'the self-explanation was lost'; end if;

  -- (c) no history at all: removed for good, lesson and all
  insert into public.books (id, title) values ('a1000000-0000-0000-0000-0000000000b3', 'No history');
  insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-0000000000b3', 'a1000000-0000-0000-0000-0000000000b3', 'S');
  insert into public.source_chunks (id, book_id, section_id, text) values ('a3000000-0000-0000-0000-0000000000b3', 'a1000000-0000-0000-0000-0000000000b3', 'a2000000-0000-0000-0000-0000000000b3', 't');
  insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-0000000000b3', 'a1000000-0000-0000-0000-0000000000b3', 'a2000000-0000-0000-0000-0000000000b3', 'a3000000-0000-0000-0000-0000000000b3', 'L', 'q');
  r := public.delete_book('a1000000-0000-0000-0000-0000000000b3');
  if not (r->>'hard_deleted')::boolean then raise exception 'a book with no history was not removed'; end if;
  if exists (select 1 from public.lessons where id = 'a4000000-0000-0000-0000-0000000000b3') then raise exception 'its lesson survived'; end if;

  -- (d) books.file_size_bytes is bounded (the owner can write it): 0 and exactly 50 MB are fine, one byte more or negative is refused
  insert into public.books (id, title, file_size_bytes) values ('a1000000-0000-0000-0000-0000000000c1', 'Size ok', 52428800);
  insert into public.books (id, title, file_size_bytes) values ('a1000000-0000-0000-0000-0000000000c2', 'Size zero', 0);
  insert into public.books (id, title, file_size_bytes) values ('a1000000-0000-0000-0000-0000000000c3', 'Size null', null);
  perform ulm_test.expect_msg($q$insert into public.books (title, file_size_bytes) values ('too big', 52428801)$q$, 'new row for relation "books" violates check constraint "books_file_size_bytes_range"');
  perform ulm_test.expect_msg($q$insert into public.books (title, file_size_bytes) values ('negative', -1)$q$, 'new row for relation "books" violates check constraint "books_file_size_bytes_range"');
  perform ulm_test.expect_msg($q$update public.books set file_size_bytes = 99999999999 where id = 'a1000000-0000-0000-0000-0000000000c1'$q$, 'new row for relation "books" violates check constraint "books_file_size_bytes_range"');

  -- (e) ingestion jobs: a person may add ONE new job for their OWN book at the start, and read their own; nothing else
  insert into public.ingestion_jobs (book_id) values ('a1000000-0000-0000-0000-0000000000c1');   -- own book, defaults: allowed
  select count(*) into n from public.ingestion_jobs where book_id = 'a1000000-0000-0000-0000-0000000000c1';
  if n <> 1 then raise exception 'the person cannot read the job they added'; end if;
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, stage) values ('a1000000-0000-0000-0000-0000000000c2', 'done')$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, stage) values ('a1000000-0000-0000-0000-0000000000c2', 'generating_cards')$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, max_attempts) values ('a1000000-0000-0000-0000-0000000000c2', 1000)$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, cursor_attempt) values ('a1000000-0000-0000-0000-0000000000c2', 2)$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, leased_until) values ('a1000000-0000-0000-0000-0000000000c2', now() + interval '1 year')$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, last_error) values ('a1000000-0000-0000-0000-0000000000c2', 'x')$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, reingest) values ('a1000000-0000-0000-0000-0000000000c2', true)$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, waiting_on_agent_since) values ('a1000000-0000-0000-0000-0000000000c2', now())$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, skipped_positions) values ('a1000000-0000-0000-0000-0000000000c2', 5)$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, consecutive_skipped_positions) values ('a1000000-0000-0000-0000-0000000000c2', 2)$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id, cursor_chunk_index) values ('a1000000-0000-0000-0000-0000000000c2', 5)$q$, '42501');
  perform ulm_test.expect_err($q$insert into public.ingestion_jobs (book_id) values ('c1000000-0000-0000-0000-000000000001')$q$, '%book % not found%');  -- another person's book
  perform ulm_test.expect_err($q$update public.ingestion_jobs set stage = 'done'$q$, '42501');
  perform ulm_test.expect_err($q$update public.ingestion_jobs set max_attempts = 1000$q$, '42501');
  perform ulm_test.expect_err($q$delete from public.ingestion_jobs$q$, '42501');
end $$;
rollback;

\echo == 8c. search leaves out a hidden book (match_source_chunks is SECURITY DEFINER: the row rule on books does not reach it)
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
declare q vector(384) := array_fill(0.1::real, array[384])::vector; r jsonb; n int;
begin
  insert into public.books (id, title) values ('a1000000-0000-0000-0000-0000000000d1', 'Searchable');
  insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-0000000000d1', 'a1000000-0000-0000-0000-0000000000d1', 'S');
  insert into public.source_chunks (id, book_id, section_id, text, embedding, embedding_model) values ('a3000000-0000-0000-0000-0000000000d1', 'a1000000-0000-0000-0000-0000000000d1', 'a2000000-0000-0000-0000-0000000000d1', 'findable words', q, 'm');
  -- history (an adopted lesson), so that deleting the book HIDES it instead of removing it
  insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-0000000000d1', 'a1000000-0000-0000-0000-0000000000d1', 'a2000000-0000-0000-0000-0000000000d1', 'a3000000-0000-0000-0000-0000000000d1', 'L', 'q');
  insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('a6000000-0000-0000-0000-0000000000d1', 'a4000000-0000-0000-0000-0000000000d1', 'Do it');
  insert into public.lesson_verdicts (promotion_id, verdict) values ('a6000000-0000-0000-0000-0000000000d1', 'adopted');
  select count(*) into n from public.match_source_chunks(q, 'm', 10) where id = 'a3000000-0000-0000-0000-0000000000d1';
  if n <> 1 then raise exception 'search does not find the chunk of a visible book'; end if;
  r := public.delete_book('a1000000-0000-0000-0000-0000000000d1');
  if (r->>'hard_deleted')::boolean then raise exception 'test setup: the book was meant to be hidden, not removed'; end if;
  select count(*) into n from public.match_source_chunks(q, 'm', 10) where book_id = 'a1000000-0000-0000-0000-0000000000d1';
  if n <> 0 then raise exception 'search still finds the text of a hidden book'; end if;
  perform public.restore_book('a1000000-0000-0000-0000-0000000000d1');
  select count(*) into n from public.match_source_chunks(q, 'm', 10) where id = 'a3000000-0000-0000-0000-0000000000d1';
  if n <> 1 then raise exception 'search does not find the chunk again after the book is restored'; end if;
  -- the plain text search of the app reads source_chunks directly: the table's own rule does NOT hide a hidden book (the app joins the book)
  perform public.delete_book('a1000000-0000-0000-0000-0000000000d1');
  select count(*) into n from public.source_chunks sc join public.books b on b.id = sc.book_id where sc.book_id = 'a1000000-0000-0000-0000-0000000000d1' and b.deleted_at is null;
  if n <> 0 then raise exception 'a hidden book still looks visible through the join the app search uses'; end if;
  perform public.restore_book('a1000000-0000-0000-0000-0000000000d1');
end $$;
rollback;

\echo == 9. account purge is server-only, then removes everything of A, leaves B
-- one of A's files is ALREADY on the clean-up list: purge must not list it a second time
insert into public.pending_storage_deletions (storage_path, user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a/book.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a');
-- ... and one row of B's lists a file that sits in A's folder (the folder rule forbids that, so the rule is lifted for this setup
-- only, as the postgres role, and put back right after). Purge must still queue the file for A: B's row cannot hide it.
alter table public.pending_storage_deletions drop constraint pending_storage_deletions_path_own_folder;
insert into public.pending_storage_deletions (storage_path, user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a/hidden.pdf', 'bbbbbbbb-0000-0000-0000-00000000000b');
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
insert into public.books (id, title, file_path) values ('a1000000-0000-0000-0000-000000000004', 'Hidden', 'aaaaaaaa-0000-0000-0000-00000000000a/hidden.pdf');
-- A has four books whose files must be cleaned up: one file, and one file shared by two book rows (listed once)
update public.books set file_path = 'aaaaaaaa-0000-0000-0000-00000000000a/book.pdf' where id = 'a1000000-0000-0000-0000-000000000001';
insert into public.books (id, title, file_path) values ('a1000000-0000-0000-0000-000000000002', 'Second', 'aaaaaaaa-0000-0000-0000-00000000000a/second.pdf');
insert into public.books (id, title, file_path) values ('a1000000-0000-0000-0000-000000000003', 'Second copy', 'aaaaaaaa-0000-0000-0000-00000000000a/second.pdf');
commit;
-- who may call it: not a signed-in person (not even for their own account), not a signed-out caller; the server key may
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a')$q$, '42501');
  perform ulm_test.expect_err($q$select public.purge_user_data('bbbbbbbb-0000-0000-0000-00000000000b')$q$, '42501');
end $$;
commit;
begin;
set local role anon;
do $$ begin perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a')$q$, '42501'); end $$;
commit;
-- the function's own wall stays as a second wall: with a caller on the request, only that caller's own id is accepted
begin;
set local role service_role;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$ begin perform ulm_test.expect_err($q$select public.purge_user_data('bbbbbbbb-0000-0000-0000-00000000000b')$q$, '%caller may only purge their own account%'); end $$;
commit;
do $$ begin if not exists (select 1 from auth.users where id = 'bbbbbbbb-0000-0000-0000-00000000000b') then raise exception 'B was purged by a refused call'; end if; end $$;
-- a path outside the person's own folder (another person's, a ".." climb, an empty one, a non-text one) is refused, and then NOTHING happens:
-- the account stays and not even the valid path in the same list is queued (the list and the delete are one transaction)
begin;
set local role service_role;
do $$
declare before bigint;
begin
  select count(*) into before from public.pending_storage_deletions where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a', array['aaaaaaaa-0000-0000-0000-00000000000a/new.pdf', 'bbbbbbbb-0000-0000-0000-00000000000b/stolen.pdf'])$q$, '%not inside the account%');
  perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a', array['aaaaaaaa-0000-0000-0000-00000000000a/../bbbbbbbb-0000-0000-0000-00000000000b/x.pdf'])$q$, '%not inside the account%');
  perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a', array['x.pdf'])$q$, '%not inside the account%');
  perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a', array[null]::text[])$q$, '%not inside the account%');
  perform ulm_test.expect_err($q$select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a', array['aaaaaaaa-0000-0000-0000-00000000000a/' || repeat('x', 1100)])$q$, '%not inside the account%');
  if (select count(*) from public.pending_storage_deletions where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') <> before then raise exception 'a refused purge changed the clean-up list'; end if;
  if exists (select 1 from public.pending_storage_deletions where storage_path like '%/stolen.pdf' or storage_path like '%/new.pdf') then raise exception 'a path of a refused purge was queued'; end if;
  if not exists (select 1 from public.books where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') then raise exception 'a refused purge removed the data'; end if;
end $$;
commit;
do $$ begin if not exists (select 1 from auth.users where id = 'aaaaaaaa-0000-0000-0000-00000000000a') then raise exception 'a refused purge removed the account'; end if; end $$;
-- the server key purges A (no caller on the request), with the files it found in A's folder (one is already known from a book, one is new)
begin;
set local role service_role;
select public.purge_user_data('aaaaaaaa-0000-0000-0000-00000000000a', array['aaaaaaaa-0000-0000-0000-00000000000a/second.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/extra.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/extra.pdf']);
commit;
delete from public.pending_storage_deletions where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and storage_path like '%/hidden.pdf';
alter table public.pending_storage_deletions add constraint pending_storage_deletions_path_own_folder
  check (starts_with(storage_path, (user_id)::text || '/') and position('..' in storage_path) = 0);
do $$
declare r record; n bigint;
begin
  if exists (select 1 from auth.users where id = 'aaaaaaaa-0000-0000-0000-00000000000a') then raise exception 'A still exists'; end if;
  for r in select c.relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
           where ns.nspname='public' and c.relkind='r'
             and exists (select 1 from information_schema.columns k where k.table_schema='public' and k.table_name=c.relname and k.column_name='user_id') loop
    execute format('select count(*) from public.%I where user_id = %L', r.relname, 'aaaaaaaa-0000-0000-0000-00000000000a') into n;
    -- (pending_storage_deletions is deliberately excluded here: it must keep its rows, and is checked exactly below)
    if n <> 0 and r.relname <> 'pending_storage_deletions' then raise exception '% rows of A left in %', n, r.relname; end if;
  end loop;
  -- the clean-up list outlives the account: exactly one row per stored file (the old.pdf row from section 5, the book.pdf row that was already
  -- listed, hidden.pdf, which another user's row tried to hide, second.pdf, which is shared by two books and also in the list passed in, listed once,
  -- and extra.pdf, passed in twice by the server and listed once)
  if (select count(*) from public.pending_storage_deletions where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') <> 5 then
    raise exception 'expected 5 clean-up rows for A, found %', (select count(*) from public.pending_storage_deletions where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a');
  end if;
  if (select array_agg(storage_path order by storage_path) from public.pending_storage_deletions where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a')
       is distinct from array['aaaaaaaa-0000-0000-0000-00000000000a/book.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/extra.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/hidden.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/old.pdf', 'aaaaaaaa-0000-0000-0000-00000000000a/second.pdf'] then
    raise exception 'clean-up rows are not exactly the five stored files';
  end if;
  if exists (select 1 from public.pending_storage_deletions group by storage_path having count(*) > 1) then raise exception 'a file is listed twice'; end if;
  if not exists (select 1 from auth.users where id = 'bbbbbbbb-0000-0000-0000-00000000000b') then raise exception 'B was removed'; end if;
  -- reviews triggers back on after purge
  if (select count(*) from pg_trigger where tgrelid = 'public.reviews'::regclass and tgname in ('reviews_no_update','reviews_no_delete') and tgenabled = 'O') <> 2 then
    raise exception 'reviews append-only triggers not re-enabled';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.lesson_verdicts'::regclass and tgname = 'lesson_verdicts_no_update' and tgenabled = 'O') <> 1 then
    raise exception 'lesson_verdicts append-only trigger not re-enabled';
  end if;
end $$;

\echo == 10. cleanup
delete from auth.users where id in (:A, :B, 'cccccccc-0000-0000-0000-00000000000c');
delete from storage.objects where bucket_id = 'books';
delete from public.mcp_oauth_clients where client_id = 'c1';
delete from public.pending_storage_deletions where user_id in ('aaaaaaaa-0000-0000-0000-00000000000a', 'cccccccc-0000-0000-0000-00000000000c');
delete from storage.buckets where id = 'tmp-ignore';
\echo ALL CHECKS PASSED
