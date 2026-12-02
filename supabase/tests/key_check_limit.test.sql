-- Tests for 20261202000100_key_check_limit.sql. Run on a throwaway local database after the migration, as postgres.
\set ON_ERROR_STOP 1
insert into auth.users (id, aud, role, email) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'a@test.invalid'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'authenticated', 'authenticated', 'b@test.invalid');

\echo == A: ten checks pass, the eleventh is refused with a wait time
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

\echo == B: another person is not affected by A's checks
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-0000-0000-00000000000b","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-00000000000b', true);
do $$
begin
  if (public.consume_key_check()->>'allowed')::boolean is not true then raise exception 'B was refused because of A'; end if;
end $$;
commit;

\echo == C: the table cannot be read or written directly, and a signed-in person cannot reset their own count
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-0000-0000-00000000000a","role":"authenticated"}', true), set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-00000000000a', true);
do $$
begin
  begin perform 1 from public.key_check_attempts; raise exception 'A could read the table';
  exception when insufficient_privilege then null; end;
  begin delete from public.key_check_attempts; raise exception 'A could delete rows';
  exception when insufficient_privilege then null; end;
  begin insert into public.key_check_attempts (user_id) values (auth.uid()); raise exception 'A could insert rows';
  exception when insufficient_privilege then null; end;
  if (public.consume_key_check()->>'allowed')::boolean is not false then raise exception 'A is no longer limited'; end if;
end $$;
commit;

\echo == D: the signed-out role cannot call it, and a call with no caller fails
begin;
set local role anon;
do $$
begin
  begin perform public.consume_key_check(); raise exception 'anon ran consume_key_check';
  exception when insufficient_privilege then null; end;
end $$;
commit;
do $$
begin
  begin perform public.consume_key_check(); raise exception 'ran with no caller';
  exception when others then if sqlstate <> '28000' then raise; end if; end;
end $$;

\echo == E: old attempts stop counting (window of 10 minutes) and very old rows are removed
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
end $$;

\echo == F: deleting the account removes the attempts
delete from auth.users where id = 'bbbbbbbb-0000-0000-0000-00000000000b';
do $$
begin
  if exists (select 1 from public.key_check_attempts where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b') then raise exception 'attempts left behind'; end if;
end $$;

\echo == cleanup
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
\echo KEY CHECK LIMIT TESTS PASSED
