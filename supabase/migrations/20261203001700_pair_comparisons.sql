-- Agree or clash across books (card "Agree vs clash: find disagreement on one topic").
--
-- WHY: the concept map compares books only inside an idea already grouped as the same in two or more. Two books that take opposite sides of one topic are
-- often worded differently enough to stay apart, so their disagreement was never looked at.
--
-- TABLES: pair_comparisons holds what the person's AI said about ONE PAIR of their ideas from different books: agree, partly, disagree or not_comparable, a
-- short reason for each side, and a fingerprint (sha-256) of the text that was sent for each side. The app shows a row only while both ideas still read the
-- same: an old answer never stands for a changed idea. pair_searches holds one claim per person while a request is being made.
--
-- HOW IT IS SAVED: public.claim_pair_search marks that a request is being made, so two presses or two tabs send one request; a claim older than 2 minutes
-- counts as abandoned. public.save_pair_comparisons saves all the pairs of one answer in ONE transaction, only for the holder of the claim and only while
-- every idea is still the person's own, active, in a ready book that is not in the bin. public.release_pair_search drops the claim after a failure. All run
-- with the caller's own rights (security invoker): every row rule below holds inside them.
--
-- WHO: a signed-in person reads and writes only their own rows; both ideas must be their own, held twice: by the row rule (user_id = the caller) and by the
-- foreign keys (user_id, lesson) -> lessons, which no session, not even the server key, can get around. A connector session (claim `ulm_connector: true`)
-- can neither read nor change these tables. Signed-out people have no access.
--
-- DELETION: a pair's answer goes with either of its ideas (and so with either book) and with the account (public.purge_user_data deletes the auth user;
-- every foreign key here cascades). An idea in a book in the bin is not shown by the app.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.pair_comparisons (
  user_id uuid not null,
  lesson_a uuid not null,
  lesson_b uuid not null,
  verdict text not null,
  reason_a text not null,
  reason_b text not null,
  print_a text not null,
  print_b text not null,
  compared_at timestamptz not null default now(),
  constraint pair_comparisons_pkey primary key (user_id, lesson_a, lesson_b),
  -- one row per pair, whichever way round it was asked
  constraint pair_comparisons_ordered check (lesson_a < lesson_b),
  constraint pair_comparisons_verdict check (verdict in ('agree', 'partly', 'disagree', 'not_comparable')),
  constraint pair_comparisons_reason_a check (length(btrim(reason_a, E' \t\r\n')) > 0 and length(reason_a) <= 300),
  constraint pair_comparisons_reason_b check (length(btrim(reason_b, E' \t\r\n')) > 0 and length(reason_b) <= 300),
  constraint pair_comparisons_prints check (print_a ~ '^[0-9a-f]{64}$' and print_b ~ '^[0-9a-f]{64}$'),
  constraint pair_comparisons_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint pair_comparisons_lesson_a_fkey foreign key (user_id, lesson_a) references public.lessons (user_id, id) on delete cascade,
  constraint pair_comparisons_lesson_b_fkey foreign key (user_id, lesson_b) references public.lessons (user_id, id) on delete cascade
);
create index if not exists pair_comparisons_user_lesson_b_idx on public.pair_comparisons (user_id, lesson_b);

create table if not exists public.pair_searches (
  user_id uuid not null,
  claim uuid,
  claimed_at timestamptz,
  constraint pair_searches_pkey primary key (user_id),
  constraint pair_searches_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

alter table public.pair_comparisons enable row level security;
alter table public.pair_searches enable row level security;

revoke all on public.pair_comparisons, public.pair_searches from anon, authenticated;
grant select, insert, delete on public.pair_comparisons, public.pair_searches to authenticated;
grant update (verdict, reason_a, reason_b, print_a, print_b, compared_at) on public.pair_comparisons to authenticated;
grant update (claim, claimed_at) on public.pair_searches to authenticated;
grant select, insert, update, delete on public.pair_comparisons, public.pair_searches to service_role;

do $$
declare t text;
begin
  foreach t in array array['pair_comparisons', 'pair_searches'] loop
    execute format('drop policy if exists %I on public.%I', t || '_own_row', t);
    execute format('create policy %I on public.%I to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_own_row', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_connector', t);
    execute format($f$create policy %I on public.%I as restrictive for all to authenticated
      using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
      with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')$f$, t || '_no_connector', t);
  end loop;
end $$;

-- 'claimed': this caller may now send the one request. 'busy': another claim younger than 2 minutes holds it.
create or replace function public.claim_pair_search(p_claim uuid) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'claim_pair_search: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pairs:' || caller::text, 0));
  if exists (select 1 from public.pair_searches where user_id = caller and claim is not null and claimed_at > now() - interval '2 minutes') then
    return 'busy';
  end if;
  insert into public.pair_searches (user_id, claim, claimed_at) values (caller, p_claim, now())
    on conflict (user_id) do update set claim = excluded.claim, claimed_at = excluded.claimed_at;
  return 'claimed';
end;
$$;

-- p_rows: [{lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b}], 1 to 10 pairs.
-- 'saved' | 'lost' (a newer claim holds it) | 'changed' (an idea is no longer available, or two ideas of a pair are of one book): nothing is saved then.
create or replace function public.save_pair_comparisons(p_claim uuid, p_rows jsonb) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  n int;
  fine int;
begin
  if caller is null then
    raise exception 'save_pair_comparisons: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pairs:' || caller::text, 0));
  if not exists (select 1 from public.pair_searches where user_id = caller and claim = p_claim) then
    return 'lost';
  end if;
  n := coalesce(jsonb_array_length(p_rows), 0);
  if n < 1 or n > 10 then
    raise exception 'save_pair_comparisons: 1 to 10 pairs';
  end if;
  select count(*) into fine
    from jsonb_to_recordset(p_rows) as r(lesson_a uuid, lesson_b uuid)
    join public.lessons x on x.id = r.lesson_a and x.user_id = caller and x.status = 'active'
    join public.lessons y on y.id = r.lesson_b and y.user_id = caller and y.status = 'active' and y.book_id <> x.book_id
    join public.books bx on bx.id = x.book_id and bx.user_id = caller and bx.status = 'ready' and bx.deleted_at is null
    join public.books by_ on by_.id = y.book_id and by_.user_id = caller and by_.status = 'ready' and by_.deleted_at is null;
  if fine <> n then
    return 'changed';
  end if;
  insert into public.pair_comparisons (user_id, lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b)
    select caller, r.lesson_a, r.lesson_b, r.verdict, r.reason_a, r.reason_b, r.print_a, r.print_b
    from jsonb_to_recordset(p_rows) as r(lesson_a uuid, lesson_b uuid, verdict text, reason_a text, reason_b text, print_a text, print_b text)
  on conflict (user_id, lesson_a, lesson_b) do update
    set verdict = excluded.verdict, reason_a = excluded.reason_a, reason_b = excluded.reason_b, print_a = excluded.print_a, print_b = excluded.print_b, compared_at = now();
  update public.pair_searches set claim = null, claimed_at = null where user_id = caller;
  return 'saved';
end;
$$;

create or replace function public.release_pair_search(p_claim uuid) returns void
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'release_pair_search: no authenticated user';
  end if;
  update public.pair_searches set claim = null, claimed_at = null where user_id = caller and claim = p_claim;
end;
$$;

revoke all on function public.claim_pair_search(uuid) from public, anon;
revoke all on function public.save_pair_comparisons(uuid, jsonb) from public, anon;
revoke all on function public.release_pair_search(uuid) from public, anon;
grant execute on function public.claim_pair_search(uuid) to authenticated, service_role;
grant execute on function public.save_pair_comparisons(uuid, jsonb) to authenticated, service_role;
grant execute on function public.release_pair_search(uuid) to authenticated, service_role;
