-- Run in a NEW session after ulm_schema.test.sql (call counts are flushed when that session ends).
-- Fails if any function in `public` that the schema defines was never executed by the tests.
\set ON_ERROR_STOP 1
do $$
declare r record; missing text := '';
begin
  for r in
    select p.proname, p.oid
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and p.proname not like 'other\_app\_fn\_%'  -- test fixtures standing in for another app's functions (preexisting-objects.sql)
      and p.proname not in (
        'rls_auto_enable',              -- event trigger: exercised by creating a table (test 5d), not counted as a call
        'reject_review_mutation',       -- only ever raises; Postgres does not count calls that end in an error (tested in 3b)
        'reject_lesson_verdict_mutation' -- same; tested in 4b
      )
    order by 1
  loop
    if coalesce((select calls from pg_stat_user_functions f where f.funcid = r.oid), 0) = 0 then
      missing := missing || ' ' || r.proname;
    end if;
  end loop;
  if missing <> '' then raise exception 'functions never executed by the tests:%', missing; end if;
  raise notice 'every schema function was executed at least once';
end $$;
