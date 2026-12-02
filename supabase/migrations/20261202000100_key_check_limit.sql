-- ============================================================================
-- Limit on "check my AI key" tries: a signed-in person may start 10 key checks (saving a key or testing a stored one)
-- in any 10 minutes. Each check makes a real call to an outside AI provider, so without a limit the buttons could be
-- hammered. Apply AFTER 20261202000000_ulm_schema.sql (it only needs auth.users).
--
--   * The table has row-level security and NO policy: signed-in people cannot read or write it directly.
--   * The only way in is public.consume_key_check(), which takes the caller from auth.uid() and fixes the limit
--     inside the function (the caller cannot pass its own limit).
--   * Nothing is executable by anon.
-- ============================================================================
begin;

create table public.key_check_attempts (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  attempted_at timestamp with time zone default now() not null,
  constraint key_check_attempts_pkey primary key (id),
  constraint key_check_attempts_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade
);

create index key_check_attempts_user_time_idx on public.key_check_attempts using btree (user_id, attempted_at desc);

alter table public.key_check_attempts enable row level security;
-- (no policy on purpose: only consume_key_check() below touches this table)

revoke all on public.key_check_attempts from anon, authenticated;

create function public.consume_key_check() returns jsonb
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

revoke all on function public.consume_key_check() from public, anon, authenticated, service_role;
grant execute on function public.consume_key_check() to authenticated;

commit;
