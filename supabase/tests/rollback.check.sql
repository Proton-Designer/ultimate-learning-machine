-- Run as postgres after a migration run that FAILED part-way (an error was injected near the end,
-- psql was NOT told to stop, so the final COMMIT also ran): nothing of the schema may be left behind.
do $$
declare n int;
begin
  select count(*) into n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S', 'i');
  if n <> 0 then raise exception 'left behind: % relations in public', n; end if;
  select count(*) into n from pg_proc p where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  if n <> 0 then raise exception 'left behind: % functions in public', n; end if;
  select count(*) into n from pg_type t where t.typnamespace = 'public'::regnamespace and t.typtype = 'e';
  if n <> 0 then raise exception 'left behind: % enum types in public', n; end if;
  if exists (select 1 from storage.buckets where id = 'books') then raise exception 'left behind: the books bucket'; end if;
  select count(*) into n from pg_policies where schemaname = 'storage' and policyname like 'books_own_folder_%';
  if n <> 0 then raise exception 'left behind: % storage rules', n; end if;
  -- (pg_cron itself is created by the migration, so after a rollback the cron schema must be gone, or at least hold no timer of ours)
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname like 'ulm-%') then raise exception 'left behind: the timer'; end if;
  end if;
  if exists (select 1 from pg_event_trigger where evtname = 'ensure_rls' and evtfoid = (select oid from pg_proc where proname = 'rls_auto_enable' and pronamespace = 'public'::regnamespace)) then
    raise exception 'left behind: ensure_rls from this file';
  end if;
  if (select string_agg(extname || ':' || extnamespace::regnamespace::text, ',' order by extname) from pg_extension) is distinct from (select v from pre_check.snap where k = 'extensions') then
    raise exception 'left behind: extensions changed (now %)', (select string_agg(extname || ':' || extnamespace::regnamespace::text, ',' order by extname) from pg_extension);
  end if;
end $$;
\echo NOTHING LEFT BEHIND
