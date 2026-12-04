-- A short example with each idea (card "New books: a real example with each idea").
--
-- WHY: an idea had an example only when the person pressed for one. The request that writes an idea's questions now asks for one short example too, so no
-- extra AI request is made; this column keeps it with the idea.
--
-- WHAT: one nullable column on lessons. Old books are left as they are (nothing is filled in), and the app never overwrites a saved example. The words are
-- the AI's, not the book's: the app says so beside them.
--
-- WHO and DELETION: the column is part of the lesson row, so the lesson's own row rules, connector rules and deletion apply unchanged.
--
-- Safe to apply twice. Changes no row and no earlier file. The app works without it (no example is shown or kept).

alter table public.lessons add column if not exists ai_example text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lessons_ai_example_length' and conrelid = 'public.lessons'::regclass) then
    alter table public.lessons add constraint lessons_ai_example_length check (ai_example is null or (length(btrim(ai_example, E' \t\r\n')) > 0 and length(ai_example) <= 400));
  end if;
end $$;

comment on column public.lessons.ai_example is 'A short example of the idea written by the person''s AI with its questions; not quoted from the book.';
