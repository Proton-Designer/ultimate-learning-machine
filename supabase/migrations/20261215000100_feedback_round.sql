-- Feedback round (tester notes, 2026-12-14): hide lessons, photo stops on palace routes, friends reading + weekly/monthly points.
-- Safe to run twice. Apply BEFORE deploying the matching app code: the app filters on lessons.hidden_at.

-- ===== 1. Hide lessons =====
-- DRAFT (agent A, 2026-12-14): "This lesson is useless" = hide a lesson and its cards everywhere. Not a migration yet: the lead turns it into one.
--
-- WHAT
--   1. public.lessons.hidden_at timestamptz null. Set = the person hid the lesson. Nothing is deleted: cards, card_states and reviews stay, so
--      Restore (hidden_at back to null) brings the lesson and its cards back with their history.
--   2. A partial index for the "visible lessons of a person / of a book" reads that every screen now makes.
--   3. public.get_session_queue: due and new cards of a hidden lesson are left out (Review sessions, the feed's quick quizzes, the offline pack).
--      The body is file 20261203001400's, with ONE change: due_candidates and new_candidates also join public.lessons on hidden_at is null.
--   4. public.book_test_ideas: a hidden lesson is not one of the book's ideas, so the final test's counts (book_test_overview) and its questions
--      (start_book_test) leave it out. Same body as file 20261203000400 plus "and l.hidden_at is null".
--
-- WHO
--   Hiding is a plain UPDATE by the owner: the existing policy lessons_own_row (FOR ALL, user_id = auth.uid(), same WITH CHECK) already lets a
--   person update only their own lessons, so no SECURITY DEFINER function is needed. The app's action also filters by user_id.
--   get_session_queue stays security invoker; book_test_ideas stays a plain sql function. "create or replace" keeps their grants.
--
-- ORDER: apply BEFORE deploying the app code that reads lessons.hidden_at (the app filters on the column; without it those reads fail).
-- Safe to apply twice. Changes no data.

-- 1. the column
alter table public.lessons add column if not exists hidden_at timestamptz;

comment on column public.lessons.hidden_at is 'When the person hid this lesson ("Not useful"). Null = shown. Hidden lessons and their cards are left out of the feed, reviews, weak spots, the concept map and the final test; review history is kept.';

-- 2. the visible lessons of a person, by book
create index if not exists lessons_user_book_visible on public.lessons using btree (user_id, book_id) where hidden_at is null;

-- 3. the review queue without hidden lessons
create or replace function public.get_session_queue(p_limit_due integer, p_limit_new integer) returns table(card_id uuid, book_id uuid, queue_position integer, reason text)
  language plpgsql
  as $$
#variable_conflict use_column
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'get_session_queue: no authenticated user';
  end if;

  return query
  with recursive due_candidates as (
    select cs.id as state_id, cs.card_id, cs.book_id,
           s.id as source_id, cs.due_at, cs.stability
    from public.card_states cs
    join public.sources s on s.book_id = cs.book_id and s.kind = 'book'
    join public.books bk on bk.id = cs.book_id and bk.deleted_at is null
    join public.cards c on c.user_id = cs.user_id and c.id = cs.card_id
                       and c.suspended_at is null
    join public.lessons hl on hl.user_id = c.user_id and hl.id = c.lesson_id
                          and hl.hidden_at is null
    where cs.user_id = caller and cs.state <> 'new' and cs.due_at <= now()

  ),
  due as (
    select state_id, card_id, book_id, source_id, due_at, stability,
           row_number() over (partition by source_id order by due_at asc) as source_rank,
           row_number() over (order by due_at asc) as overall_rank
    from due_candidates
    order by due_at asc
    limit greatest(p_limit_due, 1) * 4
  ),
  warm_up as (
    select state_id, card_id, book_id, 0::int as queue_position, 'warm_up'::text as reason
    from due
    order by stability desc nulls last, due_at asc
    limit 1
  ),
  due_interleaved as (
    select card_id, book_id,
           (row_number() over (order by source_rank asc, overall_rank asc))::int as queue_position,
           'due'::text as reason
    from due
    where not exists (
      select 1 from warm_up w where w.state_id = due.state_id
    )
    limit greatest(p_limit_due - 1, 0)
  ),
  new_candidates as (
    select cs.id as state_id, cs.card_id, cs.book_id, s.id as source_id, c.lesson_id
    from public.card_states cs
    join public.sources s on s.book_id = cs.book_id and s.kind = 'book'
    join public.books bk on bk.id = cs.book_id and bk.deleted_at is null
    join public.cards c on c.user_id = cs.user_id and c.id = cs.card_id
                       and c.suspended_at is null
    join public.lessons hl on hl.user_id = c.user_id and hl.id = c.lesson_id
                          and hl.hidden_at is null
    where cs.user_id = caller and cs.state = 'new' and p_limit_new > 0

  ),
  -- the ideas among them, each with its own group (1 = useful, also for "no ranking")
  new_ideas as (
    select n.lesson_id, case i.tier when 'core' then 0 when 'nice' then 2 else 1 end as place
    from (select distinct lesson_id from new_candidates) n
    left join public.lesson_importance i on i.user_id = caller and i.lesson_id = n.lesson_id
  ),
  begun as (
    select distinct c.lesson_id
    from public.card_states cs
    join public.cards c on c.user_id = cs.user_id and c.id = cs.card_id
    where cs.user_id = caller and cs.state <> 'new' and p_limit_new > 0
  ),
  -- links between two ideas that are both still to be begun
  links as (
    select p.lesson_id, p.needs_id
    from public.lesson_prerequisites p
    join new_ideas a on a.lesson_id = p.lesson_id
    join new_ideas b on b.lesson_id = p.needs_id
    where p.user_id = caller
      and not exists (select 1 from begun x where x.lesson_id = p.lesson_id)
      and not exists (select 1 from begun x where x.lesson_id = p.needs_id)
  ),
  -- a foundation is taken as early as the earliest idea that builds on it, directly or through others
  carried as (
    select i.lesson_id, i.place from new_ideas i where exists (select 1 from links k where k.lesson_id = i.lesson_id)
    union
    select k.needs_id, c.place from carried c join links k on k.lesson_id = c.lesson_id
  ),
  -- how long the longest chain of foundations under an idea is
  chains as (
    select needs_id as lesson_id, 0 as steps from links
    union
    select k.lesson_id, h.steps + 1 from chains h join links k on k.needs_id = h.lesson_id where h.steps < 100
  ),
  idea_order as (
    select i.lesson_id, least(i.place, coalesce(c.place, i.place)) as place, coalesce(h.steps, 0) as steps
    from new_ideas i
    left join (select lesson_id, min(place) as place from carried group by lesson_id) c on c.lesson_id = i.lesson_id
    left join (select lesson_id, max(steps) as steps from chains group by lesson_id) h on h.lesson_id = i.lesson_id
  ),
  new_ranked as (
    select n.state_id, n.card_id, n.book_id, n.source_id,
           row_number() over (partition by n.source_id order by o.place, o.steps, n.state_id) as source_rank
    from new_candidates n
    join idea_order o on o.lesson_id = n.lesson_id
  ),
  new_cards as (
    select card_id, book_id,
           (row_number() over (order by source_rank asc, source_id asc, state_id asc))::int as queue_position,
           'new'::text as reason
    from new_ranked
    order by source_rank asc, source_id asc, state_id asc
    limit greatest(p_limit_new, 0)
  )
  select card_id, book_id, queue_position, reason from warm_up
  union all
  select card_id, book_id, queue_position + 1, reason from due_interleaved
  union all
  select card_id, book_id, queue_position + 1000, reason from new_cards
  order by queue_position asc;
end;
$$;

-- 4. the final test's ideas without hidden lessons
create or replace function public.book_test_ideas(p_book_id uuid) returns table (lesson_id uuid, learned boolean)
  language sql stable
  set search_path to 'public', 'pg_temp'
  as $$
  select l.id,
         exists (select 1 from public.cards c join public.card_states s on s.card_id = c.id and s.user_id = c.user_id
                  where c.lesson_id = l.id and c.user_id = l.user_id and c.suspended_at is null and s.last_rating >= 3)
    from public.lessons l
    join public.books b on b.id = l.book_id and b.user_id = l.user_id
   where l.book_id = p_book_id and l.user_id = auth.uid() and l.status = 'active' and l.hidden_at is null and b.status = 'ready' and b.deleted_at is null
     and exists (select 1 from public.cards c where c.lesson_id = l.id and c.user_id = l.user_id and c.suspended_at is null);
$$;

-- ===== 2. Photo stops on routes =====
-- DRAFT (agent E, 2026-12-14): photo stops on memory-palace routes. Not a migration yet: the lead turns it into one.
--
-- WHY: a person who has already mapped a route (their flat, say) wants to add more stops later by taking or picking a photo, so a route is never
-- limited to the places it started with.
--
-- WHAT: route_places only. A place may now be a PHOTO STOP: still_path set (a JPEG in the person's own folder of the `walks` bucket, under
-- `<user>/photos/`) and at_ms empty. Before this, still_path and at_ms had to be both set (a video stop) or both empty. Now:
--   video stop  at_ms set, still_path set (any path in the person's own folder, as before)
--   photo stop  at_ms empty, still_path set, and the path is in the person's own photos folder
--   plain place both empty
-- A typed route (kind own, body, car) may now hold photo stops, as may a video route. The app never puts one on a house route.
--
-- LIMITS kept: positions stay 1..200 (route_places_position_range). The app keeps a video route at 60 places (stops and photos together) and every
-- other route at 200, and adds at most 20 photos at a time.
--
-- WHO: unchanged. The row rules of 20261205000100 hold; the path must start with the person's own id. Storage: the `walks` bucket's policies
-- (20261206000100) already let a person read and write only the folder named by their own id, and `<user>/photos/x.jpg` is inside it; the bucket
-- already takes image/jpeg. No storage change is needed.
--
-- DELETION: the app removes a photo's file when its stop is removed, when its route is removed, and when the account goes
-- (lib/account/delete-account-server.ts empties the whole walks folder, sub-folders included).
--
-- Safe to apply twice. Needs 20261206000100. Until it is applied, adding a photo stop fails with a check violation and the app says
-- "Photo stops aren't set up on this server yet" (and removes the uploaded photos); everything else works.

alter table public.route_places drop constraint if exists route_places_video_stop;
alter table public.route_places add constraint route_places_video_stop check (
  -- a time needs a frame
  (at_ms is null or still_path is not null)
  and (at_ms is null or at_ms between 0 and 600000)
  -- every file is in the person's own folder
  and (still_path is null or (still_path like user_id::text || '/%' and length(still_path) <= 200))
  -- a frame with no time is a photo stop: its file is in the person's photos folder
  and (at_ms is not null or still_path is null or still_path like user_id::text || '/photos/%'));

-- ===== 3. Friends: reading progress, weekly and monthly points =====
-- DRAFT (agent D, Friends tab), not a migration yet: the lead turns it into supabase/migrations/<next>_group_activity.sql.
-- Feedback plan 2026-12, section 6: group members see each other's reading progress (% of the book they read now, words today) and a leaderboard by
-- points this week (from Monday) and this month.
--
-- WHY THIS SHAPE: the same push model as 20261203001200_shared_library.sql. Nobody ever reads another person's books, positions, sessions or reviews.
-- A member's OWN app works out their numbers from their own rows and sends them, through set_group_activity, to the groups where they turned that on.
-- Nothing is kept for a group where it is off: turning it off clears it (check constraints make that true for every row).
--
-- OPT-IN: "Show my points here" (show_points, exists) and "Show my reading here" (show_reading, new). Both default off, per group.
--
-- WHO: set_group_activity and set_group_reading take WHO from the session through public.group_caller() (signed out or a connector session: refused),
-- like every other function of the shared library. No person id is ever taken as an argument.
--
-- Safe to apply twice. Needs 20261203001200_shared_library.sql. Changes no row rule (group_members is already readable by fellow members, all columns).

alter table public.group_members
  add column if not exists points_month integer,
  add column if not exists show_reading boolean not null default false,
  add column if not exists reading_title text,
  add column if not exists reading_pct smallint,
  add column if not exists words_today integer,
  add column if not exists activity_updated_at timestamptz;

-- "Show my points" off clears points (now also the month's); set_group_points below is replaced first, so it never breaks the new rule.
create or replace function public.set_group_points(p_group uuid, p_show boolean, p_points integer, p_points_week integer) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  update public.group_members
    set show_points = p_show,
        points = case when p_show then p_points end,
        points_week = case when p_show then p_points_week end,
        points_month = case when p_show then points_month end
    where group_id = p_group and user_id = caller;
  if not found then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
end;
$$;

alter table public.group_members drop constraint if exists group_members_points;
alter table public.group_members add constraint group_members_points check (
  (show_points or (points is null and points_week is null and points_month is null))
  and points >= 0 and points_week >= 0 and points_month >= 0
);

alter table public.group_members drop constraint if exists group_members_reading;
alter table public.group_members add constraint group_members_reading check (
  (show_reading or (reading_title is null and reading_pct is null and words_today is null))
  and length(reading_title) <= 200
  and reading_pct between 0 and 100
  and words_today >= 0
);

-- "Show my reading" of the caller in one of their groups. Reading that isn't shown is not kept; turning it on keeps nothing until their app sends it.
create or replace function public.set_group_reading(p_group uuid, p_show boolean) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  update public.group_members
    set show_reading = p_show,
        reading_title = case when p_show then reading_title end,
        reading_pct = case when p_show then reading_pct end,
        words_today = case when p_show then words_today end
    where group_id = p_group and user_id = caller;
  if not found then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
end;
$$;

-- The caller's own points and reading, into the groups where each is shown, and nowhere else. Sent by their own app when they open it.
-- A part that is off in a group is cleared there, whatever was sent. Values out of range are refused by the check constraints (23514).
create or replace function public.set_group_activity(p_points integer, p_points_week integer, p_points_month integer, p_reading_title text, p_reading_pct integer,
  p_words_today integer) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
  title text := left(nullif(btrim(coalesce(p_reading_title, ''), E' \t\r\n'), ''), 200);
begin
  update public.group_members
    set points = case when show_points then p_points end,
        points_week = case when show_points then p_points_week end,
        points_month = case when show_points then p_points_month end,
        reading_title = case when show_reading then title end,
        reading_pct = case when show_reading and title is not null then p_reading_pct end,
        words_today = case when show_reading then p_words_today end,
        activity_updated_at = now()
    where user_id = caller and (show_points or show_reading);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['set_group_points(uuid, boolean, integer, integer)', 'set_group_reading(uuid, boolean)',
    'set_group_activity(integer, integer, integer, text, integer, integer)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end $$;

-- Tell PostgREST about the new columns and functions at once.
notify pgrst, 'reload schema';
