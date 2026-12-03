-- Connector sessions cannot write the study tables directly. (Card 14c1c; the token tables are in 20261202000300, the settings tables in ...000400, the functions in ...000500.)
--
-- WHY: the AI connector acts as one person with a short signed session (role authenticated, sub = the person; lib/mcp/session.ts) that carries the
-- claim `ulm_connector: true`. The first file's row rules let ANY signed-in session change that person's own rows in the study tables (the app's
-- own screens need that for the person's browser session). 14c1b closed the function doors (delete_book, complete_session ...), but the same results were still
-- reachable by writing the tables: hard-delete a book, set a book's status, end a study session, change cards and their schedule, write a reading
-- position. The policies below refuse insert, update and delete on those tables for a session with the claim. Reading (select) is left as it was: the read tools need it.
--
-- WHAT STAYS OPEN (the three things the planned 14c write tools do, all INSERTS and nothing else):
--   lesson_promotions   insert  (a lesson is taken up as a 30-day experiment)
--   lesson_verdicts     insert  (a verdict on an existing experiment; the log is append-only: update and delete are refused here and by its own trigger)
--   self_explanations   insert  (an ungraded reflection; update and delete refused)
-- Saving a rating (reviews, card_states) and starting or finishing a study session are NOT open: a person's study acts are the person's own.
--
-- ONE EXCEPTION INSIDE: inserting a verdict fires two triggers (security INVOKER, so they run as the connector session) that update other rows:
-- `retire_promotion_on_terminal_verdict` sets lesson_promotions.retired_at and `suspend_cards_on_adopted_verdict` suspends the lesson's cards.
-- The update rules on `lesson_promotions` and `cards` therefore let an update through when it is made BY A TRIGGER (pg_trigger_depth() > 0) and refuse
-- it when it is made directly (depth 0). Without this the allowed verdict insert would fail for a connector. A connector can only reach a
-- trigger-made update by inserting a verdict (the only trigger that updates these tables).
--
-- RULE USED: a restrictive policy is added for a command only where the first file gives a signed-in session a permissive policy that lets it through
-- (ingestion_jobs and reviews: insert only; pending_storage_deletions has a deny rule for every signed-in session, so nothing to refuse; the others have no
-- update or delete rule, or no privilege). A test reads the catalog and fails
-- when a table or command gets a new permissive rule that is neither refused nor on the list of open ones.
--
-- HOW: RESTRICTIVE policies, ANDed with the permissive ones. The person's own browser session (no claim) and the server's service key (bypasses the
-- row rules) work as before; so do the functions that write for the person (security definer, or invoker functions called from the person's own session).
-- Safe to apply twice (drop policy if exists, then create). Does not touch the first five files.

-- books
drop policy if exists books_no_connector_insert on public.books;
create policy books_no_connector_insert on public.books as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists books_no_connector_update on public.books;
create policy books_no_connector_update on public.books as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists books_no_connector_delete on public.books;
create policy books_no_connector_delete on public.books as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- book_sections
drop policy if exists book_sections_no_connector_insert on public.book_sections;
create policy book_sections_no_connector_insert on public.book_sections as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists book_sections_no_connector_update on public.book_sections;
create policy book_sections_no_connector_update on public.book_sections as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists book_sections_no_connector_delete on public.book_sections;
create policy book_sections_no_connector_delete on public.book_sections as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- source_chunks
drop policy if exists source_chunks_no_connector_insert on public.source_chunks;
create policy source_chunks_no_connector_insert on public.source_chunks as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists source_chunks_no_connector_update on public.source_chunks;
create policy source_chunks_no_connector_update on public.source_chunks as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists source_chunks_no_connector_delete on public.source_chunks;
create policy source_chunks_no_connector_delete on public.source_chunks as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- sources
drop policy if exists sources_no_connector_insert on public.sources;
create policy sources_no_connector_insert on public.sources as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists sources_no_connector_update on public.sources;
create policy sources_no_connector_update on public.sources as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists sources_no_connector_delete on public.sources;
create policy sources_no_connector_delete on public.sources as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- lessons
drop policy if exists lessons_no_connector_insert on public.lessons;
create policy lessons_no_connector_insert on public.lessons as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists lessons_no_connector_update on public.lessons;
create policy lessons_no_connector_update on public.lessons as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists lessons_no_connector_delete on public.lessons;
create policy lessons_no_connector_delete on public.lessons as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- card_states
drop policy if exists card_states_no_connector_insert on public.card_states;
create policy card_states_no_connector_insert on public.card_states as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists card_states_no_connector_update on public.card_states;
create policy card_states_no_connector_update on public.card_states as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists card_states_no_connector_delete on public.card_states;
create policy card_states_no_connector_delete on public.card_states as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- study_sessions
drop policy if exists study_sessions_no_connector_insert on public.study_sessions;
create policy study_sessions_no_connector_insert on public.study_sessions as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists study_sessions_no_connector_update on public.study_sessions;
create policy study_sessions_no_connector_update on public.study_sessions as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists study_sessions_no_connector_delete on public.study_sessions;
create policy study_sessions_no_connector_delete on public.study_sessions as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- user_stats
drop policy if exists user_stats_no_connector_insert on public.user_stats;
create policy user_stats_no_connector_insert on public.user_stats as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_stats_no_connector_update on public.user_stats;
create policy user_stats_no_connector_update on public.user_stats as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_stats_no_connector_delete on public.user_stats;
create policy user_stats_no_connector_delete on public.user_stats as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- reader_highlights
drop policy if exists reader_highlights_no_connector_insert on public.reader_highlights;
create policy reader_highlights_no_connector_insert on public.reader_highlights as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists reader_highlights_no_connector_update on public.reader_highlights;
create policy reader_highlights_no_connector_update on public.reader_highlights as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists reader_highlights_no_connector_delete on public.reader_highlights;
create policy reader_highlights_no_connector_delete on public.reader_highlights as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- reader_positions
drop policy if exists reader_positions_no_connector_insert on public.reader_positions;
create policy reader_positions_no_connector_insert on public.reader_positions as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists reader_positions_no_connector_update on public.reader_positions;
create policy reader_positions_no_connector_update on public.reader_positions as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists reader_positions_no_connector_delete on public.reader_positions;
create policy reader_positions_no_connector_delete on public.reader_positions as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- reader_sessions
drop policy if exists reader_sessions_no_connector_insert on public.reader_sessions;
create policy reader_sessions_no_connector_insert on public.reader_sessions as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists reader_sessions_no_connector_update on public.reader_sessions;
create policy reader_sessions_no_connector_update on public.reader_sessions as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists reader_sessions_no_connector_delete on public.reader_sessions;
create policy reader_sessions_no_connector_delete on public.reader_sessions as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- cards
drop policy if exists cards_no_connector_insert on public.cards;
create policy cards_no_connector_insert on public.cards as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists cards_no_connector_update on public.cards;
create policy cards_no_connector_update on public.cards as restrictive for update to authenticated
  using ((coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true' or pg_trigger_depth() > 0))
  with check ((coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true' or pg_trigger_depth() > 0));
drop policy if exists cards_no_connector_delete on public.cards;
create policy cards_no_connector_delete on public.cards as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- lesson_promotions
drop policy if exists lesson_promotions_no_connector_update on public.lesson_promotions;
create policy lesson_promotions_no_connector_update on public.lesson_promotions as restrictive for update to authenticated
  using ((coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true' or pg_trigger_depth() > 0))
  with check ((coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true' or pg_trigger_depth() > 0));
drop policy if exists lesson_promotions_no_connector_delete on public.lesson_promotions;
create policy lesson_promotions_no_connector_delete on public.lesson_promotions as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- lesson_verdicts
drop policy if exists lesson_verdicts_no_connector_update on public.lesson_verdicts;
create policy lesson_verdicts_no_connector_update on public.lesson_verdicts as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists lesson_verdicts_no_connector_delete on public.lesson_verdicts;
create policy lesson_verdicts_no_connector_delete on public.lesson_verdicts as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- self_explanations
drop policy if exists self_explanations_no_connector_update on public.self_explanations;
create policy self_explanations_no_connector_update on public.self_explanations as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists self_explanations_no_connector_delete on public.self_explanations;
create policy self_explanations_no_connector_delete on public.self_explanations as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- reviews
drop policy if exists reviews_no_connector_insert on public.reviews;
create policy reviews_no_connector_insert on public.reviews as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- ingestion_jobs
drop policy if exists ingestion_jobs_no_connector_insert on public.ingestion_jobs;
create policy ingestion_jobs_no_connector_insert on public.ingestion_jobs as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
