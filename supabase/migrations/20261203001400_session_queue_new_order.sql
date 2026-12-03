-- The review queue starts NEW cards in the order the person's own ranking and links give (card "new cards by ranking and foundations").
--
-- WHY: within a book new cards were started in the order of their random ids, so "core ideas first" (file 20261203000700) and "foundations first" (file
-- 20261203001000) held on the screens that show a book but not in what the person is actually asked to learn.
--
-- WHAT CHANGES: only public.get_session_queue, and in it only the order of the NEW cards inside one book. Due cards, the warm-up card, the two limits, which
-- cards qualify and the way books take turns (one book after another, so a session stays mixed) are as before.
--   * An idea's place is its group in the person's ranking of the book: core, then useful, then nice to know. No ranking, or an idea added after it: useful.
--   * An idea comes after the ideas it builds on, among ideas not yet begun (no card of theirs answered). So that this can hold, an idea that others build on is
--     taken as early as the earliest of those.
--   * No ranking and no links: exactly the order as before (the card's state id).
-- A circle of links (only possible by writing the table by hand) cannot loop: chains are followed 100 steps at most.
--
-- WHO: as before. The function runs with the caller's own rights (security invoker), asks for the caller's own rows, and the row rules of every table it reads
-- hold inside it. A connector session (claim `ulm_connector: true`) cannot read rankings or links, so it gets the order as before. Rights on the function are
-- not touched (create or replace keeps them): signed-in people and the server, never anon.
--
-- NEEDS files 20261203000700 and 20261203001000. Safe to apply twice. Changes no table and no data.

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
