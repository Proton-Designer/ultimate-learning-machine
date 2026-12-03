-- Free recall of a book (card F11): a person writes all they remember, then marks each idea of the book as remembered, partly or missed.
--
-- WHY: so the text is not lost and an older recall of the same book can be looked at (how many ideas were remembered, by date). It is NOT a review: no card
-- and no review date changes.
--
-- TABLES: book_recalls holds the text of one recall (its id is made on the person's device, so pressing Done again saves it once). book_recall_ideas
-- holds, per recall, one row for each idea the book had at that moment, and the person's mark on it (null: not marked).
--
-- HOW IT IS SAVED: public.save_recall writes the recall and its idea rows in ONE transaction. It runs with the caller's own rights (security invoker):
-- every row rule below holds inside it. While no idea is marked, calling it again with the same id replaces the text; afterwards nothing changes.
--
-- WHO: a signed-in person reads and writes only their own rows; the book and the ideas must be their own, held twice: by the row rule (user_id = the
-- caller) and by foreign keys (user_id, book_id) -> books and (user_id, lesson_id) -> lessons, which no session, not even the server key, can get
-- around. Only the mark of an idea row and the text of a recall can be changed. A connector session (claim `ulm_connector: true`) can neither read nor
-- change these tables. Signed-out people have no access.
--
-- DELETION: a recall goes with its book and with the account (public.purge_user_data deletes the auth user; every foreign key here cascades); an idea row
-- goes with its recall and with its lesson. Nothing else to add to the purge.
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.book_recalls (
  user_id uuid not null,
  id uuid not null,
  book_id uuid not null,
  written text not null,
  made_at timestamptz not null default now(),
  constraint book_recalls_pkey primary key (user_id, id),
  constraint book_recalls_written_length check (length(btrim(written, E' \t\r\n')) > 0 and length(written) <= 20000),
  constraint book_recalls_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_recalls_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);
create index if not exists book_recalls_user_book_idx on public.book_recalls (user_id, book_id, made_at desc);

create table if not exists public.book_recall_ideas (
  user_id uuid not null,
  recall_id uuid not null,
  lesson_id uuid not null,
  mark text,
  constraint book_recall_ideas_pkey primary key (user_id, recall_id, lesson_id),
  constraint book_recall_ideas_mark check (mark in ('remembered', 'partly', 'missed')),
  constraint book_recall_ideas_recall_fkey foreign key (user_id, recall_id) references public.book_recalls (user_id, id) on delete cascade,
  constraint book_recall_ideas_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade
);
create index if not exists book_recall_ideas_user_lesson_idx on public.book_recall_ideas (user_id, lesson_id);

alter table public.book_recalls enable row level security;
alter table public.book_recall_ideas enable row level security;

revoke all on public.book_recalls from anon, authenticated;
revoke all on public.book_recall_ideas from anon, authenticated;
grant select, insert, delete on public.book_recalls to authenticated;
grant update (written) on public.book_recalls to authenticated;
grant select, insert, delete on public.book_recall_ideas to authenticated;
grant update (mark) on public.book_recall_ideas to authenticated;
grant select, insert, update, delete on public.book_recalls to service_role;
grant select, insert, update, delete on public.book_recall_ideas to service_role;

drop policy if exists book_recalls_own_row on public.book_recalls;
create policy book_recalls_own_row on public.book_recalls to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists book_recall_ideas_own_row on public.book_recall_ideas;
create policy book_recall_ideas_own_row on public.book_recall_ideas to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists book_recalls_no_connector on public.book_recalls;
create policy book_recalls_no_connector on public.book_recalls as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists book_recall_ideas_no_connector on public.book_recall_ideas;
create policy book_recall_ideas_no_connector on public.book_recall_ideas as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- Saves one recall with the ideas it is compared against: the active lessons of the caller's own ready book that is not in the bin.
-- 'saved': new. 'replaced': the same id again before any idea was marked (the text is replaced). 'kept': marked already, nothing changed.
create or replace function public.save_recall(p_id uuid, p_book_id uuid, p_written text) returns text
  language plpgsql security invoker
  set search_path to 'public', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
  held uuid;
  ideas int;
begin
  if caller is null then
    raise exception 'save_recall: no authenticated user';
  end if;
  -- two presses at the same moment wait for each other
  perform pg_advisory_xact_lock(hashtextextended('recall:' || caller::text || ':' || p_id::text, 0));
  if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'save_recall: book not available';
  end if;

  select book_id into held from public.book_recalls where user_id = caller and id = p_id;
  if held is not null then
    if held <> p_book_id then
      raise exception 'save_recall: that recall is of another book';
    end if;
    if exists (select 1 from public.book_recall_ideas where user_id = caller and recall_id = p_id and mark is not null) then
      return 'kept';
    end if;
    update public.book_recalls set written = p_written where user_id = caller and id = p_id;
    return 'replaced';
  end if;

  insert into public.book_recalls (user_id, id, book_id, written) values (caller, p_id, p_book_id, p_written);
  insert into public.book_recall_ideas (user_id, recall_id, lesson_id)
  select caller, p_id, l.id from public.lessons l where l.user_id = caller and l.book_id = p_book_id and l.status = 'active';
  get diagnostics ideas = row_count;
  if ideas = 0 then
    raise exception 'save_recall: this book has no ideas';
  end if;
  return 'saved';
end;
$$;

revoke all on function public.save_recall(uuid, uuid, text) from public, anon;
grant execute on function public.save_recall(uuid, uuid, text) to authenticated, service_role;
