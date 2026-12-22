-- "What do you want to learn?" (learning notes): what a person says, while adding a book, they want to take away from it.
--
-- WHY: the book is processed after the upload window is gone. The notes wait here until the book's own lessons exist; then each point becomes a lesson or
-- joins one the book already has (lib/self-mastery/learning-notes). `body` is what the person wrote; `waiting` is what isn't in a lesson yet.
-- Notes added later, on the book's page, are not stored here: they go straight into lessons.
--
-- WHO: a signed-in person reads and writes only their own rows; the book must be their own, held twice: by the row rule (user_id = the caller) and by the
-- foreign key (user_id, book_id) -> books. A row can't be moved to another book. A connector session (claim `ulm_connector: true`) can neither read nor
-- change the table. Signed-out people have no access.
--
-- DELETION: goes with its book and with the account (public.purge_user_data deletes the auth user; every foreign key here cascades).
--
-- Safe to apply twice. Changes no other table and no earlier file.

create table if not exists public.book_notes (
  user_id uuid not null,
  book_id uuid not null,
  body text not null,
  waiting text not null default '',
  constraint book_notes_pkey primary key (user_id, book_id),
  constraint book_notes_body_length check (length(btrim(body, E' \t\r\n')) > 0 and length(body) <= 20000),
  constraint book_notes_waiting_length check (length(waiting) <= 20000),
  constraint book_notes_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint book_notes_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);

alter table public.book_notes enable row level security;

revoke all on public.book_notes from anon, authenticated;
grant select, insert, delete on public.book_notes to authenticated;
grant update (body, waiting) on public.book_notes to authenticated;
grant select, insert, update, delete on public.book_notes to service_role;

drop policy if exists book_notes_own_row on public.book_notes;
create policy book_notes_own_row on public.book_notes to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists book_notes_no_connector on public.book_notes;
create policy book_notes_no_connector on public.book_notes as restrictive for all to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- Tell PostgREST about the new table at once.
notify pgrst, 'reload schema';
