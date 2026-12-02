-- Local test database only. Mimics what a NEW Supabase project already contains before the ULM
-- schema is applied, created by ANOTHER role (supabase_admin), not by `postgres`:
--   * pgvector in the `extensions` schema (where the dashboard puts it), not in `public`
--   * the platform's rls_auto_enable() function and the ensure_rls event trigger
--   * a private `books` bucket with its own limits, and a public `public-assets` bucket
-- The ULM migration must leave all of these exactly as they are, and still pass every test.
-- Run as supabase_admin, after local-stubs.sql and before the migration.
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

create schema pre_check;
create table pre_check.snap (k text primary key, v text);

create function public.rls_auto_enable() returns event_trigger
  language plpgsql security definer set search_path to 'pg_catalog'
as $$
declare cmd record;
begin
  -- PRE-EXISTING PLATFORM FUNCTION (marker: the migration must not replace this text)
  for cmd in select * from pg_event_trigger_ddl_commands()
    where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') and object_type in ('table', 'partitioned table')
  loop
    if cmd.schema_name = 'public' then
      execute format('alter table if exists %s enable row level security', cmd.object_identity);
    end if;
  end loop;
end $$;
alter function public.rls_auto_enable() owner to supabase_admin;
create event trigger ensure_rls on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') execute function public.rls_auto_enable();

-- two other functions another app might already have in `public`, wide open (anon may call them):
-- one owned by supabase_admin, one by postgres (same owner as ours, but not ours)
create function public.other_app_fn_admin() returns int language sql as $$ select 1 $$;
create function public.other_app_fn_pg() returns int language sql as $$ select 2 $$;
alter function public.other_app_fn_pg() owner to postgres;
grant execute on function public.other_app_fn_admin(), public.other_app_fn_pg() to anon, authenticated, service_role;

-- a storage rule with one of our names that is EXACTLY ours: the migration must leave it alone
create policy "books_own_folder_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- a rule of another app on the same table (harmless for the folder rule: it is about another bucket); the migration must list it in a warning
create policy "some_other_app_rule" on storage.objects for select to authenticated using (bucket_id = 'public-assets');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('books', 'books', false, 1234, array['application/pdf']),
       ('public-assets', 'public-assets', true, 777, null);

insert into pre_check.snap
select 'fn_src', md5(prosrc) from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace
union all select 'fn_owner', pg_get_userbyid(proowner) from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace
union all select 'fn_acl', coalesce(proacl::text, 'null') from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace
union all select 'fn_oid', oid::text from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace
union all select 'other_admin_acl', (select proacl::text from pg_proc where proname = 'other_app_fn_admin')
union all select 'other_pg_acl', (select proacl::text from pg_proc where proname = 'other_app_fn_pg')
union all select 'rule_delete_oid', (select oid::text from pg_policy where polname = 'books_own_folder_delete')
union all select 'other_rule_oid', (select oid::text from pg_policy where polname = 'some_other_app_rule')
union all select 'evt_oid', oid::text from pg_event_trigger where evtname = 'ensure_rls'
union all select 'evt_owner', pg_get_userbyid(evtowner) from pg_event_trigger where evtname = 'ensure_rls'
union all select 'bucket_books', (select row(id, public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'books')
union all select 'bucket_assets', (select row(id, public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'public-assets')
union all select 'vector_schema', (select extnamespace::regnamespace::text from pg_extension where extname = 'vector');
grant usage on schema pre_check to postgres;
grant select on pre_check.snap to postgres;
