#!/usr/bin/env bash
# Shows the schema tests have teeth: for each mutation, break one rule in a throwaway COPY of the
# migration and confirm scripts' tests FAIL. The real migration is never changed. Local Docker only.
#   agent-job test -- scripts/test-schema-mutations.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
IMAGE="${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}"
MIG=$(ls supabase/migrations/*.sql | head -1)
WORK=$(mktemp -d)
RUNID=$$
trap 'rm -rf "$WORK"; for c in $(docker ps -aq --filter "name=ulm-mut-$RUNID-"); do docker rm -f "$c" >/dev/null 2>&1; done' EXIT

run_one() {
  local m="$1" name="ulm-mut-$RUNID-$1" out="$WORK/$1.log" mode=A
  case "$m" in pre_*) mode=B;; rb_*) mode=C;; pub_*) mode=D;; esac
  python3 scripts/schema-mutations.py "$MIG" "$m" "$WORK/$m.sql" || { echo "MUTATION $m: PATTERN NOT FOUND" ; return 2; }
  docker run -d --name "$name" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
  for _ in $(seq 1 90); do docker exec "$name" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
  sleep 8
  admin() { docker exec -i -e PGPASSWORD=test-only "$name" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
  pgsql() { docker exec -i "$name" psql -U postgres -X -v ON_ERROR_STOP=1 "$@"; }
  admin < supabase/tests/local-stubs.sql >/dev/null 2>&1
  case "$mode" in
    B) admin < supabase/tests/preexisting-objects.sql >/dev/null 2>&1 || { echo "MUTATION $m: SETUP FAILED"; docker rm -f "$name" >/dev/null; return 2; } ;;
    D) echo "insert into storage.buckets (id, name, public) values ('books', 'books', true);" | admin >/dev/null 2>&1 ;;
    C) admin >/dev/null 2>&1 <<'SQL'
create schema pre_check;
create table pre_check.snap (k text primary key, v text);
insert into pre_check.snap select 'extensions', string_agg(extname || ':' || extnamespace::regnamespace::text, ',' order by extname) from pg_extension;
grant usage on schema pre_check to postgres;
grant select on pre_check.snap to postgres;
SQL
       python3 - "$WORK/$m.sql" <<'PY'
import sys
p = sys.argv[1]; src = open(p).read(); mk = "-- 11. Storage"
assert src.count(mk) == 1
open(p, "w").write(src.replace(mk, "select 1 / 0; -- injected failure\n" + mk))
PY
       ;;
  esac
  case "$mode" in
    C) # not stopping at the first error, like pasting into an SQL editor; then nothing may be left behind
       docker exec -i "$name" psql -U postgres -X -q < "$WORK/$m.sql" >"$out" 2>&1
       if pgsql < supabase/tests/rollback.check.sql >"$out" 2>&1; then
         echo "MUTATION $m: NOT CAUGHT (nothing left behind even without the transaction)"; docker rm -f "$name" >/dev/null; return 1
       fi ;;
    D) docker exec -i "$name" psql -U postgres -X -q < "$WORK/$m.sql" >"$out" 2>&1
       if ! grep -q 'storage bucket "books" already exists and is PUBLIC' "$out"; then
         echo "MUTATION $m: caught -> the public bucket was not refused"; docker rm -f "$name" >/dev/null; return 0
       fi
       echo "MUTATION $m: NOT CAUGHT (public bucket still refused)"; docker rm -f "$name" >/dev/null; return 1 ;;
    *) if ! docker exec -i "$name" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$WORK/$m.sql" >"$out" 2>&1; then
         echo "MUTATION $m: did not even apply (counts as caught): $(grep -m1 ERROR "$out" | cut -c1-140)"; docker rm -f "$name" >/dev/null; return 0
       fi
       if [ "$mode" = B ] && ! pgsql < supabase/tests/preexisting-objects.check.sql >"$out" 2>&1; then
         echo "MUTATION $m: caught -> $(grep -m1 -E '^ERROR' "$out" | cut -c1-170)"; docker rm -f "$name" >/dev/null; return 0
       fi
       if pgsql < supabase/tests/ulm_schema.test.sql >"$out" 2>&1; then
         echo "MUTATION $m: NOT CAUGHT (tests still pass)"; docker rm -f "$name" >/dev/null; return 1
       fi ;;
  esac
  echo "MUTATION $m: caught -> $(grep -m1 -E '^ERROR' "$out" | cut -c1-170)"
  docker rm -f "$name" >/dev/null; return 0
}
export -f run_one; export MIG WORK IMAGE RUNID
bad=0
# 4 at a time
# (ULM_ONLY="name1 name2" runs just those, for a quick local try)
{ if [ -n "${ULM_ONLY:-}" ]; then printf '%s\n' $ULM_ONLY; else python3 scripts/schema-mutations.py list; fi; } | xargs -P4 -I{} bash -c 'run_one {}' | sort | tee "$WORK/summary.txt"
grep -q -E "NOT CAUGHT|PATTERN NOT FOUND" "$WORK/summary.txt" && bad=1
[ "$bad" -eq 0 ] && echo "ALL MUTATIONS CAUGHT" || { echo "SOME MUTATIONS NOT CAUGHT"; exit 1; }
