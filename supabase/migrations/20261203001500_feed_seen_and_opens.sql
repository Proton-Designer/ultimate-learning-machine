-- Two small records about a person's own use (card "Feed remembers swipes; count opened features").
--
-- WHY: the swipe feed showed the same ideas again because nothing remembered which were swiped past; and the feature list asks to "track which features we
-- actually opened".
--
-- TABLES: feed_seen holds one row per person and idea: when the person last moved on from that idea in the feed. feature_opens holds one row per person,
-- feature and day with a number: how often a page of that feature was opened. No page address, title or content is kept; the features are a fixed list.
--
-- HOW IT IS SAVED: public.note_feed_seen marks the caller's own ideas among those named (others are passed over). public.count_feature_open adds one to the
-- caller's row of that day. Both run with the caller's own rights (security invoker): every row rule below holds inside them.
--
-- WHO: a signed-in person reads and writes only their own rows; a seen idea must be their own, held twice: by the row rule (user_id = the caller) and by
-- the foreign key (user_id, lesson_id) -> lessons. A connector session (claim `ulm_connector: true`) can neither read nor change these tables. Signed-out
-- people have no access.
--
-- DELETION: a seen mark goes with its idea (and so with its book) and with the account; the counts go with the account (public.purge_user_data deletes the
-- auth user; every foreign key here cascades).
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.feed_seen (
  user_id uuid not null,
  lesson_id uuid not null,
  seen_at timestamptz not null default now(),
  constraint feed_seen_pkey primary key (user_id, lesson_id),
  constraint feed_seen_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint feed_seen_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);

create table if not exists public.feature_opens (
  user_id uuid not null,
  feature text not null,
  day date not null,
  opens int not null default 1,
  constraint feature_opens_pkey primary key (user_id, feature, day),
  constraint feature_opens_feature check (feature in ('home', 'library', 'book', 'reader', 'speed_test', 'review', 'weak_spots', 'feed', 'ask', 'concept_map', 'two_authors', 'stories', 'shared_library', 'book_test', 'recall', 'podcast', 'settings')),
  constraint feature_opens_count check (opens between 1 and 100000),
  constraint feature_opens_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

alter table public.feed_seen enable row level security;
alter table public.feature_opens enable row level security;

revoke all on public.feed_seen, public.feature_opens from anon, authenticated;
grant select, insert, delete on public.feed_seen, public.feature_opens to authenticated;
grant update (seen_at) on public.feed_seen to authenticated;
grant update (opens) on public.feature_opens to authenticated;
grant select, insert, update, delete on public.feed_seen, public.feature_opens to service_role;

do $$
declare t text;
begin
  foreach t in array array['feed_seen', 'feature_opens'] loop
    execute format('drop policy if exists %I on public.%I', t || '_own_row', t);
    execute format('create policy %I on public.%I to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_own_row', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_connector', t);
    execute format($f$create policy %I on public.%I as restrictive for all to authenticated
      using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
      with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')$f$, t || '_no_connector', t);
  end loop;
end $$;

-- Marks the caller's own ideas among those named as moved on from, now. Returns how many were marked.
create or replace function public.note_feed_seen(p_lessons uuid[]) returns int
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  n int;
begin
  if caller is null then
    raise exception 'note_feed_seen: no authenticated user';
  end if;
  if coalesce(array_length(p_lessons, 1), 0) > 50 then
    raise exception 'note_feed_seen: too many ideas';
  end if;
  insert into public.feed_seen (user_id, lesson_id)
    select caller, l.id from public.lessons l where l.user_id = caller and l.id = any (p_lessons)
  on conflict (user_id, lesson_id) do update set seen_at = now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Adds one opening of a feature to the caller's row of that day (the day is the person's own, said by the app).
create or replace function public.count_feature_open(p_feature text, p_day date) returns void
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'count_feature_open: no authenticated user';
  end if;
  insert into public.feature_opens as f (user_id, feature, day) values (caller, p_feature, p_day)
  on conflict (user_id, feature, day) do update set opens = least(f.opens + 1, 100000);
end;
$$;

revoke all on function public.note_feed_seen(uuid[]) from public, anon;
revoke all on function public.count_feature_open(text, date) from public, anon;
grant execute on function public.note_feed_seen(uuid[]) to authenticated, service_role;
grant execute on function public.count_feature_open(text, date) to authenticated, service_role;
