-- Training track: a person's own set of practices to learn by heart, kept apart from their books.
--
-- WHAT IT IS: one book of the person's own, told apart by a mark in books.reader_source_url ('ulm:training', the same way "My life lessons" is). Its practices
-- are ordinary lessons and cards, so every row rule, foreign key and deletion of those tables holds for it. No table or column is added.
--
-- WHAT CHANGES
--   1. public.get_session_queue leaves the training book out: its cards have their own session (/review/training), so they never crowd out books and books
--      never crowd out them. Same body as 20261215000100 plus that one condition, twice.
--   2. A training book can't be shared into a group: a trigger on group_books refuses it, whatever the app asks for.
--   3. The training page joins the list of pages counted as opened (lib/usage/features.ts).
--
-- WHO: get_session_queue stays security invoker. The trigger function reads one book past the row rules and answers nothing about it but the refusal.
--
-- ORDER: before or after the app code, both work. Until it is applied, training cards also turn up in the ordinary review.
-- Safe to apply twice. Changes no data and no row rule.

-- 1. the review queue without the training book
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
                        and bk.reader_source_url is distinct from 'ulm:training'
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
                        and bk.reader_source_url is distinct from 'ulm:training'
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

-- 2. never shared
create or replace function public.refuse_sharing_training() returns trigger
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
begin
  if exists (select 1 from public.books b where b.id = new.book_id and b.reader_source_url = 'ulm:training') then
    raise exception 'groups: book not available' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.refuse_sharing_training() from public, anon, authenticated;
drop trigger if exists group_books_refuse_training on public.group_books;
create trigger group_books_refuse_training before insert or update on public.group_books for each row execute function public.refuse_sharing_training();

-- 3. the pages counted as opened
alter table public.feature_opens drop constraint if exists feature_opens_feature;
alter table public.feature_opens add constraint feature_opens_feature check (feature in ('home', 'library', 'book', 'reader', 'speed_test', 'review', 'weak_spots', 'training', 'feed', 'ask', 'concept_map', 'two_authors', 'stories', 'shared_library', 'book_test', 'recall', 'podcast', 'palaces', 'palace_new', 'palace', 'palace_walk', 'route_new', 'route', 'route_record', 'house_tour', 'settings'));

notify pgrst, 'reload schema';
