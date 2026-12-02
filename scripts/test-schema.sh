#!/usr/bin/env bash
# Applies the ULM schema to brand-new, throwaway local Postgres databases (Docker) and runs the schema tests,
# including the two-user isolation checks. Three runs, each in its own new container:
#   A. an EMPTY database
#   B. a database that already has what a new Supabase project has (pgvector in `extensions`, rls_auto_enable
#      and ensure_rls owned by another role, a `books` and a `public-assets` bucket): the migration must leave
#      those alone, apply cleanly, and every test must still pass
#   C. a migration that FAILS part-way (an error is injected): nothing may be left behind
#   D. a PUBLIC bucket named books already exists: the migration refuses
#   E. storage rules named like ours that already exist but differ in ONE way: the migration refuses
# Never connects to a real project. Needs Docker. Run it through agent-job:
#   agent-job test -- scripts/test-schema.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

IMAGE="${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}"
NAME=""
trap '[ -z "$NAME" ] || docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

start_db() { # $1 = label
  [ -z "$NAME" ] || docker rm -f "$NAME" >/dev/null 2>&1 || true
  NAME="ulm-schema-test-$1-$$"
  docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
  for _ in $(seq 1 90); do
    docker exec "$NAME" pg_isready -U postgres -q 2>/dev/null && break
    sleep 2
  done
  sleep 8 # the image restarts once while it initialises
  echo "== stand-in storage schema (local only)"
  admin_sql < supabase/tests/local-stubs.sql
}
admin_sql() { docker exec -i -e PGPASSWORD=test-only "$NAME" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
pg_sql()    { docker exec -i "$NAME" psql -U postgres -X -v ON_ERROR_STOP=1; }
APPLY_OUT=""
apply_migrations() {
  APPLY_OUT=""
  for f in supabase/migrations/*.sql; do
    echo "   $f"
    out=$(docker exec -i "$NAME" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$f" 2>&1) || { echo "$out"; echo "FAILED: $f"; exit 1; }
    APPLY_OUT="$APPLY_OUT$out"$'\n'
    echo "$out" | grep -v '^NOTICE' || true
  done
}
run_tests() {
  echo "== run tests"
  pg_sql < supabase/tests/ulm_schema.test.sql
  echo "== every function was executed (separate session so call counts are flushed)"
  sleep 2
  pg_sql < supabase/tests/function_coverage.test.sql
  echo "== 20 simultaneous key checks of one person: exactly 10 allowed (the lock)"
  scripts/key-check-parallel.sh "$NAME"
  echo "== two saves of a person's 10th notification device at the same moment: exactly one is accepted (the lock)"
  scripts/device-limit-parallel.sh "$NAME"
}

echo "######## A. empty database"
start_db A
echo "== apply migrations to the empty database"
apply_migrations
# an empty database has no other rules on storage.objects: nothing to warn about
if echo "$APPLY_OUT" | grep -q "storage.objects has another rule"; then echo "FAILED: a warning about other storage rules on an empty database"; exit 1; fi
run_tests

echo "######## B. database that already has what a new Supabase project has"
start_db B
admin_sql < supabase/tests/preexisting-objects.sql
echo "== apply migrations on top of the pre-existing objects"
apply_migrations
# the other app's rule on storage.objects is listed in a warning (and left alone, see the check below); our own rules are not
if ! echo "$APPLY_OUT" | grep -q 'storage.objects has another rule "some_other_app_rule" (command SELECT, roles {authenticated})'; then
  echo "FAILED: the other storage rule was not listed in a warning"; echo "$APPLY_OUT" | grep -i warning | head; exit 1
fi
if echo "$APPLY_OUT" | grep -q 'storage.objects has another rule "books_own_folder_'; then echo "FAILED: one of OUR rules was listed as another rule"; exit 1; fi
echo "STORAGE: other rule reported, ours not"
pg_sql < supabase/tests/preexisting-objects.check.sql
run_tests
pg_sql < supabase/tests/preexisting-objects.check.sql

echo "######## C. a migration that fails part-way leaves nothing behind"
start_db C
admin_sql <<'SQL'
create schema pre_check;
create table pre_check.snap (k text primary key, v text);
insert into pre_check.snap select 'extensions', string_agg(extname || ':' || extnamespace::regnamespace::text, ',' order by extname) from pg_extension;
grant usage on schema pre_check to postgres;
grant select on pre_check.snap to postgres;
SQL
MIG=$(ls supabase/migrations/*.sql | head -1)
BROKEN=$(mktemp)
python3 - "$MIG" "$BROKEN" <<'PY'
import sys
src = open(sys.argv[1]).read()
marker = "-- 11. Storage"
assert src.count(marker) == 1
open(sys.argv[2], "w").write(src.replace(marker, "select 1 / 0; -- injected failure\n" + marker))
PY
# Deliberately NOT stopping at the first error (like pasting a file into an SQL editor): the final COMMIT still runs
set +e
docker exec -i "$NAME" psql -U postgres -X -q < "$BROKEN" > "$BROKEN.out" 2>&1
set -e
rm -f "$BROKEN"
grep -q "division by zero" "$BROKEN.out" || { echo "the injected failure did not happen"; cat "$BROKEN.out" | head -20; exit 1; }
rm -f "$BROKEN.out"
pg_sql < supabase/tests/rollback.check.sql

echo "######## D. a PUBLIC bucket named books already exists: the migration refuses, applying nothing"
start_db D
admin_sql <<'SQL'
insert into storage.buckets (id, name, public) values ('books', 'books', true);
SQL
PHASE_D_OUT=$(mktemp)
set +e
docker exec -i "$NAME" psql -U postgres -X -q < "$MIG" > "$PHASE_D_OUT" 2>&1
set -e
grep -q 'storage bucket "books" already exists and is PUBLIC' "$PHASE_D_OUT" || { echo "the public bucket was not refused"; head -20 "$PHASE_D_OUT"; rm -f "$PHASE_D_OUT"; exit 1; }
rm -f "$PHASE_D_OUT"
pg_sql <<'SQL'
do $$ begin
  if exists (select 1 from pg_tables where schemaname = 'public') then raise exception 'tables were left behind after the refusal'; end if;
  if (select public from storage.buckets where id = 'books') is not true then raise exception 'the existing bucket was changed'; end if;
end $$;
SQL
echo "PUBLIC BUCKET REFUSED, NOTHING APPLIED"

echo "######## E. an existing storage rule with one of our names that differs from ours: the migration refuses"
start_db E
scripts/storage-rule-variants.sh "$NAME" "$MIG"

echo "SCHEMA TESTS PASSED"
