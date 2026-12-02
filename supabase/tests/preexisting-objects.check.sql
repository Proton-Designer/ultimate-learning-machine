-- Run as postgres AFTER the migration was applied on top of preexisting-objects.sql: nothing that was
-- already there may have been replaced, changed or taken over.
do $$
declare
  r record;
  got text;
  n int;
begin
  for r in select k, v from pre_check.snap loop
    got := case r.k
      when 'fn_src'   then (select md5(prosrc) from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace)
      when 'fn_owner' then (select pg_get_userbyid(proowner) from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace)
      when 'fn_acl'   then (select coalesce(proacl::text, 'null') from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace)
      when 'fn_oid'   then (select oid::text from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace)
      when 'other_admin_acl' then (select proacl::text from pg_proc where proname = 'other_app_fn_admin')
      when 'other_pg_acl'    then (select proacl::text from pg_proc where proname = 'other_app_fn_pg')
      when 'rule_delete_oid' then (select oid::text from pg_policy where polname = 'books_own_folder_delete')
      when 'other_rule_oid' then (select oid::text from pg_policy where polname = 'some_other_app_rule')
      when 'evt_oid'  then (select oid::text from pg_event_trigger where evtname = 'ensure_rls')
      when 'evt_owner' then (select pg_get_userbyid(evtowner) from pg_event_trigger where evtname = 'ensure_rls')
      when 'bucket_books'  then (select row(id, public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'books')
      when 'bucket_assets' then (select row(id, public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'public-assets')
      when 'vector_schema' then (select extnamespace::regnamespace::text from pg_extension where extname = 'vector')
    end;
    if got is distinct from r.v then raise exception 'pre-existing object changed: % was [%], now [%]', r.k, r.v, got; end if;
  end loop;
  if (select extnamespace::regnamespace::text from pg_extension where extname = 'vector') <> 'extensions' then
    raise exception 'pgvector was moved out of extensions';
  end if;
  -- our own pieces are in place on top of the pre-existing ones
  select count(*) into n from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'books_own_folder_%';
  if n <> 4 then raise exception 'expected 4 books folder rules, found %', n; end if;
  if not exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'books') then raise exception 'schema not applied'; end if;
end $$;
\echo PRE-EXISTING OBJECTS UNTOUCHED
