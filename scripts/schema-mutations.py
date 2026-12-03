# Used by scripts/test-schema-mutations.sh. Each mutation breaks ONE rule in a throwaway copy of the
# migration (never the real file); the schema tests must then FAIL. Usage:
#   schema-mutations.py list | <migration.sql> <mutation-name> <output.sql>
M = {
 'rls_off_cards':        ("ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;", "ALTER TABLE public.cards DISABLE ROW LEVEL SECURITY;"),
 'vault_open_to_users':  ("elsif r.proname = any (v_server_only) then", "elsif r.proname = any (v_server_only) and r.proname <> 'get_vault_secrets' then\n      execute format('grant execute on function %s to authenticated, service_role', r.sig);\n    elsif r.proname = any (v_server_only) then"),
 'policy_open_card_states': ("CREATE POLICY card_states_own_row ON public.card_states TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));",
                              "CREATE POLICY card_states_own_row ON public.card_states TO authenticated USING (true) WITH CHECK (true);"),
 # Postgres ALSO checks an updated row against the SELECT policy, so a lone WITH CHECK (true) is not enough to let a
 # user hand a row to someone else (verified by experiment); both walls are opened here:
 'api_keys_owner_change_allowed': [("CREATE POLICY user_api_keys_update_own ON public.user_api_keys FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));",
                                    "CREATE POLICY user_api_keys_update_own ON public.user_api_keys FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK (true);"),
                                   ("CREATE POLICY user_api_keys_select_own ON public.user_api_keys FOR SELECT TO authenticated USING ((auth.uid() = user_id));",
                                    "CREATE POLICY user_api_keys_select_own ON public.user_api_keys FOR SELECT TO authenticated USING (true);")],
 'submit_review_wording': ("raise exception 'submit_review: state is required';", "raise exception 'submit_review: state is missing';"),
 'book_is_deleted_any_book': ("where id = p_book_id and (auth.uid() is null or user_id = auth.uid());", "where id = p_book_id;"),
 'unqualified_set_null': ("ON DELETE SET NULL (section_id);", "ON DELETE SET NULL;"),
 'definer_without_pg_temp': ("SET search_path TO 'public', 'pg_temp'\n    AS $$\ndeclare\n  v_uid uuid := auth.uid();\n  v_live integer;", "SET search_path TO 'public'\n    AS $$\ndeclare\n  v_uid uuid := auth.uid();\n  v_live integer;"),
 'anon_can_read':        ("revoke all on all tables in schema public from anon;", "-- (anon revoke removed)"),
 'class_subject_allowed': ("ARRAY['card'::text, 'lesson'::text, 'book'::text]", "ARRAY['class'::text, 'card'::text, 'lesson'::text, 'book'::text]"),
 'refresh_grant_touches_missing_table': ("  insert into public.mcp_oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id)\n  values (p_new_refresh_token_hash", "  update public.mcp_scheduled_actions s set token_id = v_new_id where s.token_id = v_old.id;\n  insert into public.mcp_oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id)\n  values (p_new_refresh_token_hash"),
 'refresh_grant_keeps_old_token_live': ("  update public.mcp_access_tokens set revoked_at = pg_catalog.now() where id = v_old.id;\n", ""),
 'pending_deletions_cascade_back': ("-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----\n", "-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----\nALTER TABLE ONLY public.pending_storage_deletions ADD CONSTRAINT pending_storage_deletions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;\n"),
 'purge_lists_file_twice': ("    where not exists (select 1 from public.pending_storage_deletions d where d.storage_path = f.path and d.user_id = p_user_id);", ";"),
 'purge_dedupe_ignores_user': ("d.storage_path = f.path and d.user_id = p_user_id);", "d.storage_path = f.path);"),
 'books_path_other_folder_allowed': ("starts_with(file_path, (user_id)::text || '/') AND ", ""),
 'books_path_dotdot_allowed': (" AND (POSITION(('..'::text) IN (file_path)) = 0)", ""),
 'pending_path_other_folder_allowed': ("starts_with(storage_path, (user_id)::text || '/') AND ", ""),
 'pending_path_dotdot_allowed': (" AND (POSITION(('..'::text) IN (storage_path)) = 0)", ""),
 'purge_no_distinct': [("    select distinct f.path, p_user_id", "    select f.path, p_user_id"), ("          union\n          select unnest", "          union all\n          select unnest")],
 # --- names starting pre_ run on a database that already has a new Supabase project's objects (test-schema.sh phase B),
 # rb_ run the part-way failure check (phase C), pub_ the public-bucket refusal (phase D); all others run on an empty database (phase A)
 'grant_list_typo': ("'start_session', 'submit_review'", "'start_sesion', 'submit_review'"),
 'pre_rls_auto_enable_replaced': ("if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'rls_auto_enable') then", "if true then"),
 'pre_event_trigger_guard_removed': ("  if not exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then", "  if true then"),
 'pre_bucket_overwritten': ("on conflict (id) do nothing;", "on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;"),
 'pre_loop_closes_foreign_functions': [("      and pg_get_userbyid(p.proowner) = current_user\n      and p.proname = any (v_signed_in || v_server_only || v_internal)\n", "")],
 'pre_loop_ignores_names': ("      and p.proname = any (v_signed_in || v_server_only || v_internal)\n", ""),
 'pre_vector_in_public_only': ("embedding vector(384)", "embedding public.vector(384)"),
 'rb_no_transaction': ("begin;\n\n-- pgvector may already", "\n-- pgvector may already"),
 'pub_public_bucket_accepted': ("  if (select public from storage.buckets where id = 'books') then", "  if false then"),
 # --- items: feedback notes, input limits, existing storage rules (names starting rule_ run test-schema.sh's phase E check)
 'feedback_apply_not_idempotent': ("  on conflict (user_id, agent_job_id) where agent_job_id is not null do nothing;\n  return 1;", "  ;\n  return 1;"),
 'enqueue_limit_one_byte_too_many': ("if p_input is null or octet_length(p_input::text) > 131072 then", "if p_input is null or octet_length(p_input::text) > 131073 then"),
 'enqueue_limit_one_byte_too_few': ("if p_input is null or octet_length(p_input::text) > 131072 then", "if p_input is null or octet_length(p_input::text) > 131071 then"),
 'bulk_limit_one_byte_too_many': ("if octet_length((v_unit->'input')::text) > 131072 then", "if octet_length((v_unit->'input')::text) > 131073 then"),
 'bulk_limit_one_byte_too_few': ("if octet_length((v_unit->'input')::text) > 131072 then", "if octet_length((v_unit->'input')::text) > 131071 then"),
 'note_card_not_same_user': ("ADD CONSTRAINT ai_feedback_notes_card_same_user FOREIGN KEY (user_id, card_id) REFERENCES public.cards(user_id, id) ON DELETE CASCADE;", "ADD CONSTRAINT ai_feedback_notes_card_same_user FOREIGN KEY (card_id) REFERENCES public.cards(id) ON DELETE CASCADE;"),
 'note_lesson_not_same_user': ("ADD CONSTRAINT ai_feedback_notes_lesson_same_user FOREIGN KEY (user_id, lesson_id) REFERENCES public.lessons(user_id, id) ON DELETE CASCADE;", "ADD CONSTRAINT ai_feedback_notes_lesson_same_user FOREIGN KEY (lesson_id) REFERENCES public.lessons(id) ON DELETE CASCADE;"),
 'note_job_not_same_user': ("ADD CONSTRAINT ai_feedback_notes_job_same_user FOREIGN KEY (user_id, agent_job_id) REFERENCES public.agent_jobs(user_id, id) ON DELETE SET NULL (agent_job_id);", "ADD CONSTRAINT ai_feedback_notes_job_same_user FOREIGN KEY (agent_job_id) REFERENCES public.agent_jobs(id) ON DELETE SET NULL (agent_job_id);"),
 'notes_readable_by_all': ("CREATE POLICY ai_feedback_notes_select_own ON public.ai_feedback_notes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));", "CREATE POLICY ai_feedback_notes_select_own ON public.ai_feedback_notes FOR SELECT TO authenticated USING (true);"),
 'rule_command_not_compared': ("      if e.cmd is distinct from o.cmd\n         or e.permissive is distinct from o.permissive\n", "      if e.permissive is distinct from o.permissive\n"),
 'rule_permissive_not_compared': ("         or e.permissive is distinct from o.permissive\n", ""),
 'rule_roles_not_compared': ("         or e.roles::text is distinct from o.roles::text\n", ""),
 'rule_using_not_compared': ("         or e.qual is distinct from o.qual\n", ""),
 'rule_with_check_not_compared': ("         or e.with_check is distinct from o.with_check then", "         or false then"),
 # --- fix round 3: delete_book history, size bound, ingestion jobs, other storage rules
 'delete_book_ignores_promotions': ("     and not exists (select 1 from public.lesson_promotions p join public.lessons l on l.id = p.lesson_id where l.book_id = p_book_id and l.user_id = caller)\n", ""),
 'delete_book_ignores_self_explanations': ("\n     and not exists (select 1 from public.self_explanations s join public.lessons l on l.id = s.lesson_id where l.book_id = p_book_id and l.user_id = caller) then", " then"),
 'file_size_check_removed': ("    CONSTRAINT books_file_size_bytes_range CHECK (((file_size_bytes IS NULL) OR ((file_size_bytes >= 0) AND (file_size_bytes <= 52428800)))),\n", ""),
 'file_size_limit_one_byte_over': ("(file_size_bytes <= 52428800)", "(file_size_bytes <= 52428801)"),
 'file_size_negative_allowed': ("(file_size_bytes >= 0)", "(file_size_bytes >= -1)"),
 'ingestion_jobs_update_allowed': ("revoke update, delete on public.ingestion_jobs from authenticated;\n", ""),
 'ingestion_jobs_insert_any_stage': ("(stage = 'queued'::public.ingest_stage) AND ", ""),
 'ingestion_jobs_insert_any_attempts': ("(cursor_attempt = 0) AND (max_attempts = 3) AND ", ""),
 'ingestion_jobs_insert_leased_or_error': ("(leased_until IS NULL) AND (last_error IS NULL) AND ", ""),
 'ingestion_jobs_insert_reingest': ("(NOT reingest) AND ", ""),
 'ingestion_jobs_insert_chunk_index': ("(cursor_chunk_index IS NULL) AND ", ""),
 'ingestion_jobs_insert_skipped': ("(skipped_positions = 0) AND ", ""),
 'ingestion_jobs_insert_consecutive_skipped': ("(consecutive_skipped_positions = 0) AND ", ""),
 'ingestion_jobs_insert_waiting_on_agent': ("(consecutive_skipped_positions = 0) AND (waiting_on_agent_since IS NULL)", "(consecutive_skipped_positions = 0)"),
 'ingestion_jobs_readable_by_all': ("CREATE POLICY ingestion_jobs_select_own ON public.ingestion_jobs FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));", "CREATE POLICY ingestion_jobs_select_own ON public.ingestion_jobs FOR SELECT TO authenticated USING (true);"),
 'pre_storage_other_rules_not_listed': ("      and policyname not in ('books_own_folder_select', 'books_own_folder_insert', 'books_own_folder_update', 'books_own_folder_delete')\n", "      and false\n"),
 'storage_lists_our_own_rules': ("      and policyname not in ('books_own_folder_select', 'books_own_folder_insert', 'books_own_folder_update', 'books_own_folder_delete')\n", ""),
 # --- fix: account purge is server-only; search leaves out a hidden book
 'purge_granted_to_signed_in': ("'get_session_queue', 'mark_feedback_note_seen', 'match_source_chunks',\n    'reader_save_position',", "'get_session_queue', 'mark_feedback_note_seen', 'match_source_chunks', 'purge_user_data',\n    'reader_save_position',"),
 'search_shows_hidden_books': ("    and b.deleted_at is null   -- a hidden (deleted) book is not searchable: this function is SECURITY DEFINER, so the row rule on books does not apply here\n", ""),
 'purge_own_id_wall_removed': ("  if auth.uid() is not null and auth.uid() <> p_user_id then\n    raise exception 'purge_user_data: caller may only purge their own account';\n  end if;\n", ""),
 # the file paths the server passes in are no longer checked (any path, another person's too, would be queued under this account)
 'purge_path_check_removed': ("  foreach v_path in array coalesce(p_paths, '{}') loop\n    if v_path is null or length(v_path) > 1024 or not starts_with(v_path, p_user_id::text || '/') or position('..' in v_path) > 0 then\n      raise exception 'purge_user_data: a file path is not inside the account''s own folder';\n    end if;\n  end loop;\n", ""),
 # the file paths the server passes in are ignored (only the books' own paths are queued): files found in the folder would be left behind
 'purge_paths_ignored': ("          select unnest(coalesce(p_paths, '{}'))) f", "          select b2.file_path from public.books b2 where false) f"),
 'purge_skips_verdicts': ("  alter table public.lesson_verdicts disable trigger lesson_verdicts_no_update;\n", ""),
 'reviews_not_append_only': ("CREATE TRIGGER reviews_no_update BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.reject_review_mutation();", "-- (trigger removed)"),
 'storage_policy_any_folder': ("using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],\n    ['books_own_folder_insert'", "using (bucket_id = 'books')$p$],\n    ['books_own_folder_insert'"),
 # --- second migration (20261202000100_key_check_limit.sql): names start with kc_; the mistake is planted in THAT file
 # (the schema file is applied unchanged first, then the broken second file)
 'kc_limit_one_too_high': ("v_max constant integer := 10;", "v_max constant integer := 11;"),
 'kc_limit_one_too_low': ("v_max constant integer := 10;", "v_max constant integer := 9;"),
 'kc_window_ignored': ("and attempted_at > now() - v_window;", ";"),
 'kc_no_caller_check': ("  if v_uid is null then\n    raise exception 'not authenticated' using errcode = '28000';\n  end if;\n", ""),
 'kc_anon_may_call': ("grant execute on function public.consume_key_check() to authenticated;", "grant execute on function public.consume_key_check() to authenticated, anon;"),
 'kc_service_role_may_call': ("grant execute on function public.consume_key_check() to authenticated;", "grant execute on function public.consume_key_check() to authenticated, service_role;"),
 'kc_table_left_open': ("revoke all on public.key_check_attempts from anon, authenticated;", "grant select, insert, update, delete on public.key_check_attempts to authenticated;\ncreate policy open_all on public.key_check_attempts for all to authenticated using (true) with check (true);"),
 'kc_table_open_to_anon': ("revoke all on public.key_check_attempts from anon, authenticated;", "grant select, insert, update, delete on public.key_check_attempts to anon;\ncreate policy open_anon on public.key_check_attempts for all to anon using (true) with check (true);"),
 'kc_old_rows_kept': ("  delete from public.key_check_attempts where user_id = v_uid and attempted_at < now() - interval '1 day';\n", ""),
 'kc_counts_everyone': ("   where user_id = v_uid and attempted_at > now() - v_window;", "   where attempted_at > now() - v_window;"),
 # (the schema's ensure_rls safety net switches row security on for every NEW table by itself, so merely leaving the line out would change nothing: the mistake is to switch it off)
 # the owner filter of the API keys table is gone (delete and read policies open): a delete by provider only would take the other person's key too
 'api_keys_delete_any': [("CREATE POLICY user_api_keys_delete_own ON public.user_api_keys FOR DELETE TO authenticated USING ((auth.uid() = user_id));", "CREATE POLICY user_api_keys_delete_own ON public.user_api_keys FOR DELETE TO authenticated USING (true);"),
                         ("CREATE POLICY user_api_keys_select_own ON public.user_api_keys FOR SELECT TO authenticated USING ((auth.uid() = user_id));", "CREATE POLICY user_api_keys_select_own ON public.user_api_keys FOR SELECT TO authenticated USING (true);")],
 # the lock per person is removed and a pause sits between the count and the insert (which makes the race certain): 20 simultaneous calls must then all be allowed, which scripts/key-check-parallel.sh refuses
 'kc_no_lock': [("  perform pg_advisory_xact_lock(hashtextextended('key_check:' || v_uid::text, 0));\n", ""),
                ("  insert into public.key_check_attempts (user_id) values (v_uid);\n  return jsonb_build_object('allowed', true);", "  perform pg_sleep(0.3);\n  insert into public.key_check_attempts (user_id) values (v_uid);\n  return jsonb_build_object('allowed', true);")],
 'kc_rls_off': ("alter table public.key_check_attempts enable row level security;", "alter table public.key_check_attempts disable row level security;"),
 # --- third migration (20261202000200_due_card_timer.sql): names start with dt_; the mistake is planted in THAT file
 'dt_timer_renamed': ("select cron.schedule(\n  'ulm-due-cards-every-15min',", "select cron.schedule(\n  'ulm-due-cards-renamed',"),
 'dt_every_minute': ("'*/15 * * * *',", "'* * * * *',"),
 'dt_wrong_path': ("|| '/api/notifications/due',", "|| '/api/notifications/other',"),
 'dt_no_secret_check': ("  and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret')\n", ""),
 'dt_no_address_check': ("where exists (select 1 from vault.decrypted_secrets where name = 'app_url')\n  and exists", "where true\n  and exists"),
 'dt_runs_with_nobody_subscribed': ("\n  and exists (select 1 from public.push_subscriptions);$cmd$);", ";$cmd$);"),
 'dt_hard_coded_address': ("url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/notifications/due',", "url := 'https://ulm.example.com/api/notifications/due',"),
 # the device limit (trigger in the third migration): each mistake must fail the SQL tests (5g f to k) or scripts/device-limit-parallel.sh
 'dt_dev_limit_11': ("  v_max constant integer := 10;\nbegin\n  if new.user_id is null", "  v_max constant integer := 11;\nbegin\n  if new.user_id is null"),
 'dt_dev_limit_never': (">= v_max then\n    raise exception 'at most", ">= v_max + 1000 then\n    raise exception 'at most"),
 'dt_dev_counts_everyone': ("from public.push_subscriptions where user_id = new.user_id) >= v_max", "from public.push_subscriptions) >= v_max"),
 'dt_dev_insert_not_guarded': ("before insert or update of user_id on public.push_subscriptions", "before update of user_id on public.push_subscriptions"),
 'dt_dev_move_not_guarded': ("before insert or update of user_id on public.push_subscriptions", "before insert on public.push_subscriptions"),
 'dt_dev_wrong_code': ("using errcode = '53400'", "using errcode = 'P0001'"),
 'dt_dev_callable_by_anon': ("revoke all on function public.push_subscriptions_device_limit() from public, anon, authenticated, service_role;", "revoke all on function public.push_subscriptions_device_limit() from public;\ngrant execute on function public.push_subscriptions_device_limit() to anon;"),
 'dt_dev_refresh_counted': ("  if tg_op = 'UPDATE' and old.user_id is not distinct from new.user_id then\n    return new;  -- a refresh of the keys of a device the person already has\n  end if;\n", "  if false then\n    return new;\n  end if;\n"),
 # the lock per person is removed and a pause sits between the count and the insert (which makes the race certain): two saves at once must then both be accepted, which scripts/device-limit-parallel.sh refuses
 'dt_dev_no_lock': [("  perform pg_advisory_xact_lock(hashtextextended('push_devices:' || new.user_id::text, 0));\n", ""),
                    ("    raise exception 'at most % notification devices per person', v_max using errcode = '53400';\n  end if;\n  return new;", "    raise exception 'at most % notification devices per person', v_max using errcode = '53400';\n  end if;\n  perform pg_sleep(0.3);\n  return new;")],
 'dt_no_bearer': ("'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),", "'X-Other', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),"),
 # a key that does not carry the person, on either side, changes no behaviour the other tests try: only the catalog rule on foreign keys can see it
 'fk_without_user':     ('-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----\n', '-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----\nALTER TABLE ONLY public.reader_sessions ADD CONSTRAINT planted_without_user FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;\n'),
 'fk_to_other_key':     ('-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----\n', '-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----\nALTER TABLE ONLY public.reader_sessions ADD CONSTRAINT planted_to_other_key FOREIGN KEY (user_id) REFERENCES public.books(id) ON DELETE CASCADE;\n'),
 # --- names starting rk_ are planted in the importance ranking file (20261203000700)
 # (leaving the "enable" line out changes nothing: the first file's event trigger turns row security on for every new table; so it is turned off outright)
 'rk_rls_off':          ("alter table public.lesson_importance enable row level security;", "alter table public.lesson_importance disable row level security;"),
 # (leaving anon out of the revoke changes nothing: the first file closes the default rights of anon on new tables; so a right is handed to it outright)
 'rk_anon_reads':       ("revoke all on public.book_rankings from anon, authenticated;", "revoke all on public.book_rankings from anon, authenticated;\ngrant select on public.book_rankings to anon;"),
 'rk_rankings_open':    ("create policy book_rankings_own_row on public.book_rankings to authenticated\n  using (user_id = auth.uid())", "create policy book_rankings_own_row on public.book_rankings to authenticated\n  using (true)"),
 'rk_ideas_open':       ("create policy lesson_importance_own_row on public.lesson_importance to authenticated\n  using (user_id = auth.uid())", "create policy lesson_importance_own_row on public.lesson_importance to authenticated\n  using (true)"),
 'rk_connector_claims': ("create policy book_rankings_no_connector on public.book_rankings as restrictive", "create policy book_rankings_no_connector on public.book_rankings as permissive"),
 'rk_connector_reads':  ("create policy lesson_importance_no_connector on public.lesson_importance as restrictive", "create policy lesson_importance_no_connector on public.lesson_importance as permissive"),
 'rk_ranking_movable':  ("grant update (ranked_at, ideas, lowered, claim, claimed_at) on public.book_rankings to authenticated;", "grant update on public.book_rankings to authenticated;"),
 'rk_group_rewritable': ("grant select, insert, delete on public.lesson_importance to authenticated;", "grant select, insert, update, delete on public.lesson_importance to authenticated;"),
 'rk_any_group':        ("check (tier in ('core', 'useful', 'nice'))", "check (tier <> '')"),
 'rk_blank_reason':     ("check (length(btrim(reason, E' \\t\\r\\n')) > 0 and length(reason) <= 200)", "check (length(reason) <= 200)"),
 'rk_book_not_tied':    ("  constraint book_rankings_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade\n", "  constraint book_rankings_book_fkey check (true)\n"),
 'rk_idea_not_tied':    ("  constraint lesson_importance_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade\n", "  constraint lesson_importance_lesson_fkey check (true)\n"),
 'rk_idea_blocks_delete': ("references public.lessons (user_id, id) on delete cascade", "references public.lessons (user_id, id)"),
 'rk_two_claims':       ("    return 'busy';\n", "    null;\n"),
 'rk_claim_forever':    ("claimed_at > now() - interval '2 minutes'", "claimed_at > now() - interval '2 years'"),
 'rk_binned_claimed':   ("and status = 'ready' and deleted_at is null) then\n    raise exception 'claim_ranking", "and status = 'ready') then\n    raise exception 'claim_ranking"),
 'rk_save_any_claim':   ("    return 'lost';\n", "    null;\n"),
 'rk_other_idea_saved': ("    return 'changed';\n", "    null;\n"),
 'rk_core_unlimited':   ("raise exception 'save_ranking: too many core ideas';", "null;"),
 'rk_claim_kept':       ("lowered = p_lowered, claim = null, claimed_at = null", "lowered = p_lowered"),
 'rk_release_any':      ("where user_id = auth.uid() and book_id = p_book_id and claim = p_claim;", "where user_id = auth.uid() and book_id = p_book_id;"),
 'rk_anon_calls':       ("revoke all on function public.claim_ranking(uuid, uuid) from public, anon;", "grant execute on function public.claim_ranking(uuid, uuid) to anon;"),
}
# The ONLY mutations allowed to be refused while the file is being applied (setup), with the exact error each must give.
# Any other setup error is a problem with the test run, not a caught mistake.
SETUP_REFUSED = {
 'grant_list_typo': 'privileges: function public.start_sesion is not defined by this file (or not owned by postgres)',
 'pre_event_trigger_guard_removed': 'Non-superuser owned event trigger must execute a non-superuser owned function',
 'pre_rls_auto_enable_replaced': 'function "rls_auto_enable" already exists with same argument types',
 'pre_vector_in_public_only': 'type "public.vector" does not exist',
}
import sys
if sys.argv[1] == 'setup-error':
    import os
    ov = os.environ.get('ULM_TEST_SETUP_ERROR_OVERRIDE', '')   # test-harness self-test only: "name|text"
    if ov.split('|', 1)[0] == sys.argv[2]:
        print(ov.split('|', 1)[1]); sys.exit(0)
    print(SETUP_REFUSED.get(sys.argv[2], '')); sys.exit(0)
if sys.argv[1] == 'list':
    print('\n'.join(M)); sys.exit(0)
src = open(sys.argv[1]).read()
which = sys.argv[2]
pairs = M[which] if isinstance(M[which], list) else [M[which]]
out = src
for old, new in pairs:
    if out.count(old) < 1:
        sys.exit(f'MUTATION {which}: pattern not found')
    out = out.replace(old, new, 1)
open(sys.argv[3], 'w').write(out)
