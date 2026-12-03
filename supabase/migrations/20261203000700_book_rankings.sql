-- Importance ranking of a book's ideas (card F16): on the person's press their own AI sorts the book's ideas into core, useful and nice to know.
--
-- WHY: lessons.rank is the order ULM picked the ideas in, not how much an idea matters and not its place in the book. This keeps the ranking the person asked
-- for beside the lessons; nothing about the lessons themselves changes.
--
-- TABLES: book_rankings holds one row per person and book: when it was ranked (null: not yet), how many ideas were ranked, how many the AI called core
-- beyond the limit, and the claim of a ranking now being made. lesson_importance holds one row per ranked idea: its group and one short reason.
--
-- HOW IT IS SAVED: public.claim_ranking marks that a request is being made, so two presses or two tabs send one request; a claim older than 2 minutes counts
-- as abandoned. public.save_ranking replaces the book's whole ranking in ONE transaction, only for the holder of the claim, and holds the limit on core ideas
-- (a fifth, rounded up). public.release_ranking drops the claim after a failure. All three run with the caller's own rights (security invoker): every row rule
-- below holds inside them.
--
-- WHO: a signed-in person reads and writes only their own rows; the book and the ideas must be their own, held twice: by the row rule (user_id = the caller)
-- and by foreign keys (user_id, book_id) -> books and (user_id, lesson_id) -> lessons, which no session, not even the server key, can get around. A connector
-- session (claim `ulm_connector: true`) can neither read nor change these tables. Signed-out people have no access.
--
-- DELETION: a ranking goes with its book and with the account (every foreign key here cascades); an idea row goes with its ranking and with its lesson.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.book_rankings (
  user_id uuid not null,
  book_id uuid not null,
  ranked_at timestamptz,
  ideas int not null default 0,
  lowered int not null default 0,
  claim uuid,
  claimed_at timestamptz,
  constraint book_rankings_pkey primary key (user_id, book_id),
  constraint book_rankings_counts check (ideas >= 0 and lowered >= 0),
  constraint book_rankings_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_rankings_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);

create table if not exists public.lesson_importance (
  user_id uuid not null,
  book_id uuid not null,
  lesson_id uuid not null,
  tier text not null,
  reason text not null,
  constraint lesson_importance_pkey primary key (user_id, lesson_id),
  constraint lesson_importance_tier check (tier in ('core', 'useful', 'nice')),
  constraint lesson_importance_reason check (length(btrim(reason, E' \t\r\n')) > 0 and length(reason) <= 200),
  constraint lesson_importance_ranking_fkey foreign key (user_id, book_id) references public.book_rankings (user_id, book_id) on delete cascade,
  constraint lesson_importance_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);
create index if not exists lesson_importance_user_book_idx on public.lesson_importance (user_id, book_id);

alter table public.book_rankings enable row level security;
alter table public.lesson_importance enable row level security;

revoke all on public.book_rankings from anon, authenticated;
revoke all on public.lesson_importance from anon, authenticated;
grant select, insert, delete on public.book_rankings to authenticated;
grant update (ranked_at, ideas, lowered, claim, claimed_at) on public.book_rankings to authenticated;
grant select, insert, delete on public.lesson_importance to authenticated;
grant select, insert, update, delete on public.book_rankings to service_role;
grant select, insert, update, delete on public.lesson_importance to service_role;

drop policy if exists book_rankings_own_row on public.book_rankings;
create policy book_rankings_own_row on public.book_rankings to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists lesson_importance_own_row on public.lesson_importance;
create policy lesson_importance_own_row on public.lesson_importance to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists book_rankings_no_connector on public.book_rankings;
create policy book_rankings_no_connector on public.book_rankings as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists lesson_importance_no_connector on public.lesson_importance;
create policy lesson_importance_no_connector on public.lesson_importance as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- 'claimed': this caller may now send the one request. 'busy': another claim younger than 2 minutes holds the book.
create or replace function public.claim_ranking(p_book_id uuid, p_claim uuid) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'claim_ranking: no authenticated user';
  end if;
  -- two presses at the same moment wait for each other
  perform pg_advisory_xact_lock(hashtextextended('ranking:' || caller::text || ':' || p_book_id::text, 0));
  if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'claim_ranking: book not available';
  end if;
  if exists (select 1 from public.book_rankings where user_id = caller and book_id = p_book_id and claim is not null and claimed_at > now() - interval '2 minutes') then
    return 'busy';
  end if;
  insert into public.book_rankings (user_id, book_id, claim, claimed_at) values (caller, p_book_id, p_claim, now())
    on conflict (user_id, book_id) do update set claim = excluded.claim, claimed_at = excluded.claimed_at;
  return 'claimed';
end;
$$;

-- Replaces the book's whole ranking. p_rows: [{"lesson_id", "tier", "reason"}], one for each idea that was sent.
-- 'saved'. 'lost': the claim is no longer this caller's (a later request took over). 'changed': an idea that was sent is no longer an active idea of the book.
-- Nothing is saved except on 'saved'.
create or replace function public.save_ranking(p_book_id uuid, p_claim uuid, p_rows jsonb, p_lowered int) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  n int;
  here int;
begin
  if caller is null then
    raise exception 'save_ranking: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ranking:' || caller::text || ':' || p_book_id::text, 0));
  if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'save_ranking: book not available';
  end if;
  if not exists (select 1 from public.book_rankings where user_id = caller and book_id = p_book_id and claim = p_claim) then
    return 'lost';
  end if;
  n := coalesce(jsonb_array_length(p_rows), 0);
  if n = 0 then
    raise exception 'save_ranking: nothing to save';
  end if;
  select count(distinct l.id) into here
    from jsonb_to_recordset(p_rows) as r(lesson_id uuid)
    join public.lessons l on l.id = r.lesson_id and l.user_id = caller and l.book_id = p_book_id and l.status = 'active';
  if here <> n then
    return 'changed';
  end if;
  if (select count(*) from jsonb_to_recordset(p_rows) as r(tier text) where r.tier = 'core') > (n + 4) / 5 then
    raise exception 'save_ranking: too many core ideas';
  end if;
  delete from public.lesson_importance where user_id = caller and book_id = p_book_id;
  insert into public.lesson_importance (user_id, book_id, lesson_id, tier, reason)
    select caller, p_book_id, r.lesson_id, r.tier, r.reason from jsonb_to_recordset(p_rows) as r(lesson_id uuid, tier text, reason text);
  update public.book_rankings set ranked_at = now(), ideas = n, lowered = p_lowered, claim = null, claimed_at = null where user_id = caller and book_id = p_book_id;
  return 'saved';
end;
$$;

-- Drops this caller's own claim after a request that saved nothing. Any earlier ranking stays.
create or replace function public.release_ranking(p_book_id uuid, p_claim uuid) returns void
  language sql security invoker
  set search_path to 'public', 'pg_temp'
as $$
  update public.book_rankings set claim = null, claimed_at = null where user_id = auth.uid() and book_id = p_book_id and claim = p_claim;
$$;

revoke all on function public.claim_ranking(uuid, uuid) from public, anon;
revoke all on function public.save_ranking(uuid, uuid, jsonb, int) from public, anon;
revoke all on function public.release_ranking(uuid, uuid) from public, anon;
grant execute on function public.claim_ranking(uuid, uuid) to authenticated, service_role;
grant execute on function public.save_ranking(uuid, uuid, jsonb, int) to authenticated, service_role;
grant execute on function public.release_ranking(uuid, uuid) to authenticated, service_role;
