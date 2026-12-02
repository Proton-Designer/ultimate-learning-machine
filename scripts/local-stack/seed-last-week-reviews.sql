-- Makes the weekly recap card show something: 14 reviews spread over last week (Sunday to Saturday, Chicago time, the default time zone),
-- every fifth one rated "Again" (rating 1). Needs person A (ana@local.test) to own at least one card, i.e. a processed book.
--   scripts/local-stack/psql.sh < scripts/local-stack/seed-last-week-reviews.sql
-- Safe to run twice (it just adds more reviews). Local throwaway database only.
-- The reviews table takes the owner from the signed-in caller (reviews are never written on someone's behalf), so this session says it is ana.
select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'ana@local.test'), false);
with me as (select id as user_id from auth.users where email = 'ana@local.test'),
     mine as (select c.id as card_id, c.book_id, c.user_id, row_number() over (order by c.id) - 1 as k, count(*) over () as total
              from public.cards c join me on me.user_id = c.user_id join public.books b on b.id = c.book_id and b.deleted_at is null),
     w as (select ((now() at time zone 'America/Chicago')::date - extract(dow from (now() at time zone 'America/Chicago'))::int - 7) as sunday)
insert into public.reviews (card_id, user_id, book_id, rating, reviewed_at, request_retention, state_after, learning_steps_after)
select m.card_id, m.user_id, m.book_id,
       case when n % 5 = 0 then 1 else 3 end,
       (((w.sunday + (n % 7)) + time '12:00') at time zone 'America/Chicago') + (n || ' minutes')::interval,
       0.9, 'review', 0
from generate_series(1, 14) n
cross join w
join mine m on m.k = (n - 1) % (select max(total) from mine);
select count(*) as reviews_added_for_last_week from public.reviews r join auth.users u on u.id = r.user_id where u.email = 'ana@local.test';
