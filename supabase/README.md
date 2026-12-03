# ULM database

Seventeen files, applied in this order (each once, as the `postgres` role). **The first twelve are applied to the real project (the seventh to twelfth, `20261203000100_concept_matches.sql`, `20261203000200_own_context.sql`, `20261203000300_lesson_stories.sql`, `20261203000400_book_tests.sql`, `20261203000500_podcast_episodes.sql` and `20261203000600_book_recalls.sql` below, on 2026-12-03). Do not run them again there. The thirteenth to fifteenth, `20261203000700_book_rankings.sql`, `20261203000800_lesson_angles.sql` and `20261203000900_book_goals.sql`, are applied there too (2026-12-03). The sixteenth and seventeenth, `20261203001000_prerequisites_and_comparisons.sql` and `20261203001200_shared_library.sql`, are applied there too (2026-12-03).** 1. `20261202000000_ulm_schema.sql` (the schema), 2. `20261202000100_key_check_limit.sql` (the limit on AI key checks), 3. `20261202000200_due_card_timer.sql` (the every-15-minutes "cards are due" timer; it does nothing until the vault has `app_url` and `cron_secret`, and while nobody has a notification device; the same file also holds the rule that a person can have at most 10 notification devices: a trigger on `push_subscriptions` that takes one lock per person, so two saves at the same moment cannot both pass it), 4. `20261202000300_connector_session_guard.sql` (restrictive row rules: a session carrying the AI connector's marker cannot write the connector's own token, code and key tables), 5. `20261202000400_connector_session_guard_more.sql` (the same kind of rules for the AI key, AI choice, settings, profile and notification-device tables, and no reading of the AI key rows or the notification addresses by a connector session), 6. `20261202000500_connector_function_guards.sql` (the database functions that delete, restore or finish things, restart book processing or use up allowances refuse a connector session). Applying a file twice is safe for 4 to 13; 1 to 3 are for an empty project only.

`migrations/20261202000000_ulm_schema.sql` is the whole starting schema, for an EMPTY Supabase project (run once, as the `postgres` role). It was written from the final state of the database objects ULM uses in the app it is being extracted from, not by replaying that app's 200+ migrations.

`migrations/20261203000100_concept_matches.sql` (concept map matches, applied to the real project): the table `concept_matches`, each person's own answers "these two lessons are / are not the same idea". A row is the person's own and both lessons are theirs (row rule, and foreign keys `(user_id, lesson)`), connector sessions cannot add, change or remove rows, signed-out callers have no rights, rows go with either lesson or the account. Safe to apply twice; tested in `integration-promotions/concepts.itest.ts`.

`migrations/20261203000200_own_context.sql` ("About you" and lesson examples, applied to the real project): the tables `user_context` (a person's few lines about their role, businesses and goals) and `lesson_examples` (the example their own AI made for a lesson). Own rows only; an example's lesson is the person's own (foreign key `(user_id, lesson_id)`); connector sessions can neither read nor change either table; signed-out callers have no rights; an example goes with its lesson, both go with the account. Safe to apply twice; tested in `integration-promotions/own-context.itest.ts`.

`migrations/20261203000300_lesson_stories.sql` (audio stories, applied to the real project): the table `lesson_stories`, the story a person's own AI made for a lesson (text only; the browser reads it aloud). Same rules as `lesson_examples`: own rows, the lesson is the person's own, connector sessions can neither read nor change it, signed-out callers have no rights, goes with the lesson and the account, safe to apply twice; tested in `integration-promotions/stories.itest.ts`.

`migrations/20261203000800_lesson_angles.sql` (more on an idea): the table `lesson_angles`, what a person's own AI wrote about one of their lessons when asked (one row per lesson and kind). Same rules as `lesson_stories`: own rows only, no connector session, nothing for signed-out people, goes with its lesson, book and account.

`migrations/20261203000400_book_tests.sql` (the final test of a book, a tenth file, applied to the real project): the tables `book_tests` and `book_test_questions` and the functions `book_test_ideas`, `book_test_overview`, `start_book_test` and `answer_book_test`. A person reads only their own tests and cannot write the tables: starting and answering go through the two functions, so pass or fail comes only from answers. An answer is saved with `submit_review` (an ordinary review) together with its rating, once. Connector sessions can neither read the tables nor call the two writing functions; signed-out callers have no rights; goes with the book and the account; safe to apply twice. Tested in `integration-promotions/book-test.itest.ts`.

`migrations/20261203000500_podcast_episodes.sql` (podcast mode, applied to the real project): the table `podcast_episodes`, one part of a two-voice conversation a person's own AI wrote about up to four lessons (text only; the browser reads it aloud). A part hangs on its first lesson: own rows, that lesson is the person's own (foreign key `(user_id, lesson_id)`), connector sessions can neither read nor change it, signed-out callers have no rights, goes with the lesson, the book and the account, safe to apply twice; tested in `integration-promotions/podcast.itest.ts`.

`migrations/20261203000600_book_recalls.sql` (free recall of a book): the tables `book_recalls` (what a person wrote, one per recall) and `book_recall_ideas` (the ideas it is compared against and the person's mark on each) and the function `save_recall`, which writes both in one transaction with the caller's own rights. A person reads and writes only their own rows; only a recall's text and an idea's mark can be changed; connector sessions can neither read nor change; signed-out callers have no rights; goes with the book and the account; safe to apply twice. Tested in `integration-promotions/recall.itest.ts` and section 5i of the schema test.

`migrations/20261203000700_book_rankings.sql` (importance ranking of a book's ideas, applied to the real project): the tables `book_rankings` (per person and book: when it was ranked, how many ideas, how many the AI called core beyond the limit, and the claim of a ranking being made) and `lesson_importance` (per ranked idea: core, useful or nice to know, and one short reason), and the functions `claim_ranking`, `save_ranking` and `release_ranking`, all with the caller's own rights. One request at a time per book (a claim older than 2 minutes counts as abandoned); a ranking is replaced whole in one transaction, only by the claim's holder, with at most a fifth of the ideas (rounded up) core. A person reads and writes only their own rows, the book and the ideas must be their own, connector sessions can neither read nor change, signed-out callers have no rights, rows go with the lesson, the book and the account; safe to apply twice. Tested in `integration-promotions/ranking.itest.ts` and section 5j of the schema test.

`migrations/20261203000900_book_goals.sql` (a goal per book): the table `book_goals`, one goal per book in the person's own words. A person reads and writes only their own rows, only on their own books; only the goal can be changed; connector sessions can neither read nor change; signed-out callers have no rights; goes with the book and the account; safe to apply twice. Tested in section 5k of the schema test and `integration-promotions/goals.itest.ts`.

`migrations/20261203001000_prerequisites_and_comparisons.sql` (prerequisite order and "do the books agree?"): `book_prerequisites` and `lesson_prerequisites` (which ideas of a book build on which), `concept_comparisons` and `comparison_reasons` (agree, partly or clash for an idea found in two books or more, with a reason per lesson), and their claim, save and release functions, all with the caller's own rights. Same rules as the ranking file: own rows only, one request at a time, saved whole by the claim's holder, connector sessions can neither read nor change, signed-out callers have no rights, rows go with the lesson, the book and the account; safe to apply twice. Tested in section 5l of the schema test and `integration-promotions/foundations.itest.ts`.

`migrations/20261203001200_shared_library.sql` (shared library and leaderboard): the tables `study_groups`, `group_members`, `group_books` and `group_join_tries`. Members of a group read that group's rows and nobody else's; what is shared is a copy (a book's title and main ideas; points when turned on), so no row rule of an earlier table changes. Every write goes through a function that takes the caller from the session; the join code is read by the group's owner only; 10 wrong codes an hour. Points are sent by the person's own session and not checked by the database. Connector sessions and signed-out callers can do nothing. One trigger is added to `books`: a book put in the bin stops being shared. Leaving a group removes what the person shared there; the owner leaving ends the group; everything of a person goes with the account. Safe to apply twice. Tested in section 5m of the schema test and `integration-promotions/groups.itest.ts`.

`migrations/20261202000100_key_check_limit.sql` is the second file (apply it after the first, also as `postgres`): the table `key_check_attempts` and the function `consume_key_check()`, which limits how often a signed-in person may start a check of an AI key (10 in any 10 minutes; each check makes a real call to an outside AI provider). The table has row security and NO policy on purpose (only the function touches it; named as a server-only exception in the tests). The function takes the caller from `auth.uid()`, so it is granted to `authenticated` ONLY: signed-out callers and the server key (`service_role`, which has no caller) have no right to run it, and a call with no caller is refused (sqlstate 28000). The tests apply EVERY file in `migrations/` in name order, so both files are covered by the same runs (section 5f of `tests/ulm_schema.test.sql`: ten pass and the eleventh is refused with a wait time, another person is not affected, the table cannot be read or written by signed-in or signed-out callers, who can call it, the 10-minute window and the one-day clean-up).

## Test it (local, empty, throwaway; never touches a real project)

```
agent-job test -- scripts/test-schema.sh
```

To also prove the tests have teeth (breaks one rule at a time in a throwaway copy and checks the tests fail; 81 mutations, 13 of them planted in the second migration):

```
agent-job test -- scripts/test-schema-mutations.sh
```

Needs Docker. It runs five times (phases A to E), each in a new `supabase/postgres` container that is removed afterwards:

- **A. empty database:** applies the migration, runs `tests/ulm_schema.test.sql`, then (in a new session) `tests/function_coverage.test.sql`, which fails if any function in the schema was never executed.
- **B. what a new Supabase project already has:** first creates, as another role, pgvector in the `extensions` schema, the platform's `rls_auto_enable()` and `ensure_rls`, a private `books` bucket with its own limits, a public `public-assets` bucket and two foreign functions in `public` (`tests/preexisting-objects.sql`). The migration must apply cleanly, leave every one of them exactly as it was (`tests/preexisting-objects.check.sql`), and still pass all tests.
- **C. a migration that fails part-way:** an error is injected before the storage section and the file is run WITHOUT stopping at the first error (like pasting it into an SQL editor); nothing may be left behind (`tests/rollback.check.sql`).
- **D. a public `books` bucket already exists:** the migration refuses and applies nothing.
- **E. a storage rule with one of our names already exists but differs from ours** (five cases: USING, WITH CHECK, roles, command, permissive/restrictive): the migration stops with an error naming the rule and applies nothing (`scripts/storage-rule-variants.sh`).

`agent-job test -- scripts/test-mutation-harness.sh` shows each guard of the planted-mistake run failing once (not caught, pattern not found, unexpected or failed setup, missing/doubled/extra result); only the four mistakes named in `SETUP_REFUSED` in `schema-mutations.py` may be refused while the file is applied, each with its exact error. The test covers: row-level security on every table, nothing for the anonymous role, foreign-key shape, the full study loop (queue, review, completion), append-only review and verdict logs, card pausing after a lesson is adopted, the book-processing and agent-job functions, the private `books` bucket, the timer, account purge, and a two-user check that neither user can read or change the other's rows (tables, functions, search, storage).

## What is in it

38 tables in the first file (the second adds `key_check_attempts`, 39 in all): books, book_sections, source_chunks, lessons, cards, sources, card_states, reviews, self_explanations, study_sessions, user_settings, user_stats, fsrs_user_parameters, ingestion_jobs, ingestion_job_stage_attempts, ingestion_driver_heartbeats, pending_storage_deletions, lesson_promotions, lesson_verdicts, reader_positions, reader_highlights, reader_sessions, ulm_weekly_recaps, ai_feedback_notes, agent_jobs, user_api_keys, user_ai_preferences, ai_usage_log, push_subscriptions, book_ready_notification_log, due_card_notification_log, profiles, and the connector tables mcp_access_tokens, mcp_audit_log, mcp_oauth_clients, mcp_oauth_codes, mcp_oauth_refresh_tokens, mcp_rate_limit_buckets.

Also: the private `books` storage bucket and its per-user folder rules, the `ensure_rls` safety net, and the every-minute book-processing timer.

## Applying it to a project that already has things in it

The migration is meant for an empty project, and also copes with what a new Supabase project ships with:

- Extensions use `create extension if not exists`; pgvector is found wherever it already lives (`public` or `extensions`): the vector type is written without a schema and `match_source_chunks` has `public, extensions, pg_temp` as its search path.
- `rls_auto_enable()` and the `ensure_rls` event trigger are created only if missing; existing ones (whoever owns them) are not replaced, dropped or changed.
- The `books` bucket is created only if missing; an existing one keeps its size limit and file types. If it is PUBLIC the migration stops and applies nothing. The four `books_own_folder_*` storage rules are created only if no rule of that name exists. An existing rule of that name is left alone ONLY if it is exactly ours (command, permissive/restrictive, roles, USING and WITH CHECK all equal); otherwise the file stops with an error and applies nothing. The `public-assets` bucket is never touched.
- The privilege step only touches functions this file created and owns, by name. Functions already in `public` (another app's, extension functions) are left as they are. A name this file is meant to open that does not exist is an error.
- The whole file is one transaction: if anything fails, nothing is applied (tested, including when the failure is not the first error).

## Left out on purpose

School (classes, class_assessments, questions, `submit_question_review`, question rows in `card_states` and the queue), `lesson_promotions.area_id`, reflection cards, end-of-hour reflections, card-to-day links, `work_sessions` (replaced by `study_sessions`), morning briefs, weekly narratives, the `kill_list` connector scope, `seed_meditations_deck` (no longer used at sign-up).

## Differences from the old schema the app code must follow

- `work_sessions` -> `study_sessions` (no `kind`; `local_date` is required). `start_session` / `complete_session` / `submit_review` keep their names and arguments. Code that reads or writes the table directly (`build-session.ts`, `app/api/test/end-work-session`) must use the new table name.
- `get_session_queue` returns `(card_id, book_id, queue_position, reason)`: the `question_id` column is gone.
- `card_states` and `reviews`: `question_id` (and `reviews.correct`, which only the question path used) are gone; `card_id` and `book_id` are never null.
- `agent_jobs.kind` allows only the three `self_mastery.*` kinds; `subject_type` is `card`, `lesson` or `book`.
- `profiles` keeps only `user_id, display_name, timezone, onboarding_completed, ai_monthly_spend_cap_usd`. The due-card notification code read `profiles.checkin_window_start`; it should use `user_settings.notification_time` instead.
- `user_settings` drops the sleep, focus-target, Qur'an-reminder, weekday-baseline and home-visibility columns.
- `submit_review` error wording is unchanged (the offline queue matches it).

## Security differences (deliberate)

- `delete_book` removes a book for good only if it has NO study history; with reviews, an adopted lesson (a promotion and its verdicts) or a self-explanation it is hidden instead (`restore_book` brings it back). Before, only reviews counted, and a book with an adopted lesson could not be deleted at all (the verdict log is append-only).
- `books.file_size_bytes` must be between 0 and 52428800 (50 MB): the owner can write that column, so the database bounds it. The app should still read the real size from Storage.
- A signed-in person can READ their own `ingestion_jobs` and INSERT one new job for their own book at the start (stage `queued`, default attempts, nothing claimed). They cannot update or delete one (no policy, and the privileges are revoked): stage, attempts and lease belong to the worker.

- Nothing is executable or readable by `anon`. Every function is closed by default and opened explicitly at the end of the migration; the user-callable ones go to `authenticated` + `service_role`, the worker/connector ones to `service_role` only. `get_vault_secrets` is service-role only.
- Every policy is limited to `authenticated`. Signed-in users cannot TRUNCATE. Future tables and functions in `public` start closed.
- `book_is_deleted` answers a signed-in caller only about their own books (it used to answer for any book id); the server, with no caller, can still ask about any.
- Every function that runs with extra rights pins its search path (`public, pg_temp`, or empty).
- `purge_user_data` is SERVER-ONLY (granted to `service_role`, not to signed-in people): the app deletes an account only after it has checked the current password and a typed confirmation, and a signed-in session (a stolen cookie, an unlocked laptop) must not be able to skip that by calling the function itself. The function still refuses, as a second wall, any id other than the caller's own when a caller is on the request.
- `purge_user_data(p_user_id, p_paths text[] default '{}')`: the server passes the files it found in the person's storage folder, and they go on the clean-up list IN THE SAME TRANSACTION that deletes the account (all or nothing: a failed or refused purge leaves the list exactly as it was, so a live account's files are never queued for deletion). Every path must start with the person's own id and `/` and contain no `..`; any other path (another person's, empty, null, over 1024 characters, more than 50000 paths) refuses the whole call and nothing is deleted. The books' own `file_path` values are still queued too, and a file is listed once.
- `match_source_chunks` leaves out the chunks of a hidden (deleted) book (it is SECURITY DEFINER, so the row rule on `books` does not reach it); restoring the book brings them back.
- `purge_user_data` also lifts the verdict log's lock while it deletes an account (it only lifted the review log's before, so deleting an account with a verdict failed).
- `pending_storage_deletions` has NO foreign key to `auth.users` on purpose: the clean-up list must outlive the account it came from (a cascade deleted the rows `purge_user_data` had just written, leaving the files in storage). The column stays NOT NULL and the table keeps row-level security.
- Three tables have row-level security and no policy on purpose (server only): `ingestion_driver_heartbeats`, `mcp_oauth_clients`, `mcp_rate_limit_buckets`.

## Still to do after applying it (not part of the SQL)

- Check the safety net is in place (the file only prints a WARNING, and goes on, if it cannot install it): `select evtname from pg_event_trigger where evtname = 'ensure_rls';` must return one row. If it does not, every new table must enable row-level security by itself.
- Read the warnings the file printed: one per OTHER rule found on `storage.objects` (not ours, left as it is). Permissive rules are OR-ed, so one that lets people into each other's folders would defeat the folder rule.

- Set the timer's two vault secrets; until both exist the timer does nothing: `select vault.create_secret('<app address>', 'app_url');` and `select vault.create_secret('<long random secret>', 'self_mastery_ingestion_secret');` (same value as the app's `SELF_MASTERY_INGESTION_SECRET`).
- The second timer (notifications, weekly recap, cleanup jobs such as `sweep_agent_jobs`, `mcp_rate_limit_prune`, `mcp_oauth_prune_stale_clients`) is not created here: it depends on the app's heartbeat endpoint, which does not exist yet.
- Nothing creates a `profiles` row at sign-up (the app did it during onboarding). Decide whether to add a sign-up trigger.
- Regenerate `lib/supabase/database.types.ts` from the new database.
- The connector signs sessions with `SUPABASE_LEGACY_JWT_SECRET`; whether a new project offers that key is untested here.
