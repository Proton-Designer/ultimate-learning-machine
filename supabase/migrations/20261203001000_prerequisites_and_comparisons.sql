-- Prerequisite order and "do the books agree?" (card F20): on the person's press their own AI says which ideas of a book build on which, and, for an idea
-- found in two or more books, whether the books agree.
--
-- WHY: neither can be worked out from what is stored (lessons.rank is not a place in the book, and a shared idea is only a matter of wording). These tables
-- keep what the person asked for beside the lessons; nothing about the lessons themselves changes.
--
-- TABLES: book_prerequisites holds one row per person and book: when the links were found, which ideas were sent, how many links were left out because they
-- would have made a circle, and the claim of a request now being made. lesson_prerequisites holds one row per link: lesson_id builds on needs_id.
-- concept_comparisons holds one row per compared idea, filed under one of its lessons (anchor_id, the smallest id): agree, partly or clash, how many lessons
-- were compared, and the claim. comparison_reasons holds one short reason per lesson that was compared. A comparison is shown only while the idea has exactly
-- that many lessons and every one of them has its reason: a deleted lesson takes its reason with it, so without the number an old answer about three
-- lessons would pass for one about the two that are left.
--
-- HOW IT IS SAVED: public.claim_prerequisites / claim_comparison mark that a request is being made, so two presses or two tabs send one request; a claim
-- older than 2 minutes counts as abandoned. public.save_prerequisites / save_comparison replace the whole answer in ONE transaction, only for the holder of
-- the claim. public.release_prerequisites / release_comparison drop the claim after a failure. All run with the caller's own rights (security invoker): every
-- row rule below holds inside them.
--
-- WHO: a signed-in person reads and writes only their own rows; books and lessons must be their own, held twice: by the row rule (user_id = the caller) and
-- by foreign keys on (user_id, ...), which no session, not even the server key, can get around. A connector session (claim `ulm_connector: true`) can neither
-- read nor change these tables. Signed-out people have no access.
--
-- DELETION: everything goes with the account; a book's links go with the book; a link goes with either of its lessons; a comparison goes with the lesson it is
-- filed under, a reason with its lesson (fewer reasons than lessons compared: the comparison is not shown any more). Every foreign key here cascades.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.book_prerequisites (
  user_id uuid not null,
  book_id uuid not null,
  found_at timestamptz,
  lesson_ids uuid[] not null default '{}',
  dropped int not null default 0,
  claim uuid,
  claimed_at timestamptz,
  constraint book_prerequisites_pkey primary key (user_id, book_id),
  constraint book_prerequisites_dropped check (dropped >= 0),
  constraint book_prerequisites_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_prerequisites_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);

create table if not exists public.lesson_prerequisites (
  user_id uuid not null,
  book_id uuid not null,
  lesson_id uuid not null,
  needs_id uuid not null,
  constraint lesson_prerequisites_pkey primary key (user_id, lesson_id, needs_id),
  constraint lesson_prerequisites_not_itself check (lesson_id <> needs_id),
  constraint lesson_prerequisites_head_fkey foreign key (user_id, book_id) references public.book_prerequisites (user_id, book_id) on delete cascade,
  constraint lesson_prerequisites_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade,
  constraint lesson_prerequisites_needs_fkey foreign key (user_id, needs_id) references public.lessons (user_id, id) on delete cascade
);
create index if not exists lesson_prerequisites_user_book_idx on public.lesson_prerequisites (user_id, book_id);
create index if not exists lesson_prerequisites_user_needs_idx on public.lesson_prerequisites (user_id, needs_id);

create table if not exists public.concept_comparisons (
  user_id uuid not null,
  anchor_id uuid not null,
  stance text,
  lesson_count int,
  compared_at timestamptz,
  claim uuid,
  claimed_at timestamptz,
  constraint concept_comparisons_pkey primary key (user_id, anchor_id),
  constraint concept_comparisons_stance check (stance in ('agree', 'partly', 'clash')),
  constraint concept_comparisons_lesson_count check (lesson_count >= 2),
  constraint concept_comparisons_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint concept_comparisons_anchor_fkey foreign key (user_id, anchor_id) references public.lessons (user_id, id) on delete cascade
);

create table if not exists public.comparison_reasons (
  user_id uuid not null,
  anchor_id uuid not null,
  lesson_id uuid not null,
  reason text not null,
  constraint comparison_reasons_pkey primary key (user_id, anchor_id, lesson_id),
  constraint comparison_reasons_reason check (length(btrim(reason, E' \t\r\n')) > 0 and length(reason) <= 300),
  constraint comparison_reasons_head_fkey foreign key (user_id, anchor_id) references public.concept_comparisons (user_id, anchor_id) on delete cascade,
  constraint comparison_reasons_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);
create index if not exists comparison_reasons_user_lesson_idx on public.comparison_reasons (user_id, lesson_id);

alter table public.book_prerequisites enable row level security;
alter table public.lesson_prerequisites enable row level security;
alter table public.concept_comparisons enable row level security;
alter table public.comparison_reasons enable row level security;

revoke all on public.book_prerequisites, public.lesson_prerequisites, public.concept_comparisons, public.comparison_reasons from anon, authenticated;
grant select, insert, delete on public.book_prerequisites, public.lesson_prerequisites, public.concept_comparisons, public.comparison_reasons to authenticated;
grant update (found_at, lesson_ids, dropped, claim, claimed_at) on public.book_prerequisites to authenticated;
grant update (stance, lesson_count, compared_at, claim, claimed_at) on public.concept_comparisons to authenticated;
grant select, insert, update, delete on public.book_prerequisites, public.lesson_prerequisites, public.concept_comparisons, public.comparison_reasons to service_role;

do $$
declare t text;
begin
  foreach t in array array['book_prerequisites', 'lesson_prerequisites', 'concept_comparisons', 'comparison_reasons'] loop
    execute format('drop policy if exists %I on public.%I', t || '_own_row', t);
    execute format('create policy %I on public.%I to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_own_row', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_connector', t);
    execute format($p$create policy %I on public.%I as restrictive for all to authenticated
      using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
      with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')$p$, t || '_no_connector', t);
  end loop;
end $$;

-- ---- which ideas build on which ----

-- 'claimed': this caller may now send the one request. 'busy': another claim younger than 2 minutes holds the book.
create or replace function public.claim_prerequisites(p_book_id uuid, p_claim uuid) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'claim_prerequisites: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('prerequisites:' || caller::text || ':' || p_book_id::text, 0));
  if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'claim_prerequisites: book not available';
  end if;
  if exists (select 1 from public.book_prerequisites where user_id = caller and book_id = p_book_id and claim is not null and claimed_at > now() - interval '2 minutes') then
    return 'busy';
  end if;
  insert into public.book_prerequisites (user_id, book_id, claim, claimed_at) values (caller, p_book_id, p_claim, now())
    on conflict (user_id, book_id) do update set claim = excluded.claim, claimed_at = excluded.claimed_at;
  return 'claimed';
end;
$$;

-- Replaces the book's links. p_lessons: the ideas that were sent. p_links: [{"lesson_id", "needs_id"}], both among them.
-- 'saved'. 'lost': a later request took over. 'changed': an idea that was sent is no longer an active idea of the book. Nothing is saved except on 'saved'.
create or replace function public.save_prerequisites(p_book_id uuid, p_claim uuid, p_lessons uuid[], p_links jsonb, p_dropped int) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  n int := coalesce(array_length(p_lessons, 1), 0);
begin
  if caller is null then
    raise exception 'save_prerequisites: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('prerequisites:' || caller::text || ':' || p_book_id::text, 0));
  if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'save_prerequisites: book not available';
  end if;
  if not exists (select 1 from public.book_prerequisites where user_id = caller and book_id = p_book_id and claim = p_claim) then
    return 'lost';
  end if;
  if n = 0 then
    raise exception 'save_prerequisites: nothing to save';
  end if;
  if (select count(*) from public.lessons where id = any (p_lessons) and user_id = caller and book_id = p_book_id and status = 'active') <> n then
    return 'changed';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_links) as r(lesson_id uuid, needs_id uuid) where not (r.lesson_id = any (p_lessons) and r.needs_id = any (p_lessons))) then
    raise exception 'save_prerequisites: a link outside the ideas sent';
  end if;
  delete from public.lesson_prerequisites where user_id = caller and book_id = p_book_id;
  insert into public.lesson_prerequisites (user_id, book_id, lesson_id, needs_id)
    select caller, p_book_id, r.lesson_id, r.needs_id from jsonb_to_recordset(p_links) as r(lesson_id uuid, needs_id uuid);
  update public.book_prerequisites set found_at = now(), lesson_ids = p_lessons, dropped = p_dropped, claim = null, claimed_at = null where user_id = caller and book_id = p_book_id;
  return 'saved';
end;
$$;

create or replace function public.release_prerequisites(p_book_id uuid, p_claim uuid) returns void
  language sql security invoker
  set search_path to 'public', 'pg_temp'
as $$
  update public.book_prerequisites set claim = null, claimed_at = null where user_id = auth.uid() and book_id = p_book_id and claim = p_claim;
$$;

-- ---- do the books agree ----

create or replace function public.claim_comparison(p_anchor uuid, p_claim uuid) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'claim_comparison: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('comparison:' || caller::text || ':' || p_anchor::text, 0));
  if not exists (select 1 from public.lessons l join public.books b on b.id = l.book_id and b.user_id = l.user_id
                 where l.id = p_anchor and l.user_id = caller and l.status = 'active' and b.status = 'ready' and b.deleted_at is null) then
    raise exception 'claim_comparison: idea not available';
  end if;
  if exists (select 1 from public.concept_comparisons where user_id = caller and anchor_id = p_anchor and claim is not null and claimed_at > now() - interval '2 minutes') then
    return 'busy';
  end if;
  insert into public.concept_comparisons (user_id, anchor_id, claim, claimed_at) values (caller, p_anchor, p_claim, now())
    on conflict (user_id, anchor_id) do update set claim = excluded.claim, claimed_at = excluded.claimed_at;
  return 'claimed';
end;
$$;

-- Replaces the comparison filed under p_anchor. p_rows: [{"lesson_id", "reason"}], one for each lesson that was compared, from two books or more.
create or replace function public.save_comparison(p_anchor uuid, p_claim uuid, p_stance text, p_rows jsonb) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  n int := coalesce(jsonb_array_length(p_rows), 0);
  here int;
  books_here int;
  with_anchor int;
begin
  if caller is null then
    raise exception 'save_comparison: no authenticated user';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('comparison:' || caller::text || ':' || p_anchor::text, 0));
  if not exists (select 1 from public.concept_comparisons where user_id = caller and anchor_id = p_anchor and claim = p_claim) then
    return 'lost';
  end if;
  select count(distinct l.id), count(distinct l.book_id), count(*) filter (where l.id = p_anchor) into here, books_here, with_anchor
    from jsonb_to_recordset(p_rows) as r(lesson_id uuid)
    join public.lessons l on l.id = r.lesson_id and l.user_id = caller and l.status = 'active'
    join public.books b on b.id = l.book_id and b.user_id = caller and b.status = 'ready' and b.deleted_at is null;
  if n = 0 or here <> n or books_here < 2 or with_anchor <> 1 then
    return 'changed';
  end if;
  if p_stance is null then
    raise exception 'save_comparison: nothing to save';
  end if;
  delete from public.comparison_reasons where user_id = caller and anchor_id = p_anchor;
  insert into public.comparison_reasons (user_id, anchor_id, lesson_id, reason)
    select caller, p_anchor, r.lesson_id, r.reason from jsonb_to_recordset(p_rows) as r(lesson_id uuid, reason text);
  update public.concept_comparisons set stance = p_stance, lesson_count = n, compared_at = now(), claim = null, claimed_at = null where user_id = caller and anchor_id = p_anchor;
  return 'saved';
end;
$$;

create or replace function public.release_comparison(p_anchor uuid, p_claim uuid) returns void
  language sql security invoker
  set search_path to 'public', 'pg_temp'
as $$
  update public.concept_comparisons set claim = null, claimed_at = null where user_id = auth.uid() and anchor_id = p_anchor and claim = p_claim;
$$;

revoke all on function public.claim_prerequisites(uuid, uuid), public.save_prerequisites(uuid, uuid, uuid[], jsonb, int), public.release_prerequisites(uuid, uuid),
  public.claim_comparison(uuid, uuid), public.save_comparison(uuid, uuid, text, jsonb), public.release_comparison(uuid, uuid) from public, anon;
grant execute on function public.claim_prerequisites(uuid, uuid), public.save_prerequisites(uuid, uuid, uuid[], jsonb, int), public.release_prerequisites(uuid, uuid),
  public.claim_comparison(uuid, uuid), public.save_comparison(uuid, uuid, text, jsonb), public.release_comparison(uuid, uuid) to authenticated, service_role;
