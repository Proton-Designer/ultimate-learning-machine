#!/usr/bin/env bash
# Shows the schema tests have teeth: for each planted mistake, break ONE rule in a throwaway COPY of the
# migration and confirm the tests FAIL. The real migration is never changed. Local Docker only.
#   agent-job test -- scripts/test-schema-mutations.sh
# Only the mistakes listed in schema-mutations.py (SETUP_REFUSED) may be refused while the file is applied, each with
# its exact error; any other setup error, a setup that fails, a missing or doubled result all FAIL the run.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
IMAGE="${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}"
MIG=$(ls supabase/migrations/*.sql | head -1)
KC=supabase/migrations/20261202000100_key_check_limit.sql   # the second migration (key check limit); applied after the schema file in every run that runs the tests
DT=supabase/migrations/20261202000200_due_card_timer.sql    # the third migration (the "cards are due" timer); applied after the second in every run that runs the tests
RK=supabase/migrations/20261203000700_book_rankings.sql     # importance ranking; mistakes named rk_* are planted in it (it is in LATER, where the planted copy takes its place)
# Later files the tests need, applied unchanged after the third (the new tables of the concept map, of "About you", of stories, of the final test and of podcast mode). NOT every later file: 20261202000500 replaces functions
# of the first two files, which would put the unchanged copy back over a mistake planted there (its own test holds those copies equal to the originals).
# If the tests come to need another file, the clean run below fails until it is listed here.
LATER="supabase/migrations/20261203000100_concept_matches.sql supabase/migrations/20261203000200_own_context.sql supabase/migrations/20261203000300_lesson_stories.sql supabase/migrations/20261203000400_book_tests.sql supabase/migrations/20261203000500_podcast_episodes.sql supabase/migrations/20261203000600_book_recalls.sql supabase/migrations/20261203000700_book_rankings.sql supabase/migrations/20261203000800_lesson_angles.sql supabase/migrations/20261203000900_book_goals.sql supabase/migrations/20261203001000_prerequisites_and_comparisons.sql supabase/migrations/20261203001200_shared_library.sql supabase/migrations/20261203001300_session_default_12.sql supabase/migrations/20261203001400_session_queue_new_order.sql supabase/migrations/20261203001500_feed_seen_and_opens.sql supabase/migrations/20261203001600_test_answer_confidence.sql supabase/migrations/20261203001700_pair_comparisons.sql supabase/migrations/20261203001800_lesson_ai_example.sql supabase/migrations/20261203001900_offline_reviews.sql supabase/migrations/20261205000100_memory_palaces.sql"
WORK=$(mktemp -d)
RUNID=$$
trap 'rm -rf "$WORK"; for c in $(docker ps -aq --filter "name=ulm-mut-$RUNID-"); do docker rm -f "$c" >/dev/null 2>&1; done' EXIT

run_one() {
  local m="$1" name="ulm-mut-$RUNID-$1" out="$WORK/$1.log" mode=A exp err
  case "$m" in pre_*) mode=B;; rb_*) mode=C;; pub_*) mode=D;; rule_*) mode=E;; esac
  # kc_* mistakes are planted in the SECOND migration (the schema file is then applied unchanged, first); all others in the schema file (the second migration then follows unchanged)
  # dt_* mistakes are planted in the THIRD migration (the first two are then applied unchanged)
  local first second third="$DT" laters="$LATER"
  case "$m" in
    rk_*) python3 scripts/schema-mutations.py "$RK" "$m" "$WORK/$m.sql" || { echo "MUTATION $m: PATTERN NOT FOUND"; return 2; }; first="$MIG"; second="$KC"; laters="${LATER/"$RK"/$WORK/$m.sql}" ;;
    kc_*) python3 scripts/schema-mutations.py "$KC" "$m" "$WORK/$m.sql" || { echo "MUTATION $m: PATTERN NOT FOUND"; return 2; }; first="$MIG"; second="$WORK/$m.sql" ;;
    dt_*) python3 scripts/schema-mutations.py "$DT" "$m" "$WORK/$m.sql" || { echo "MUTATION $m: PATTERN NOT FOUND"; return 2; }; first="$MIG"; second="$KC"; third="$WORK/$m.sql" ;;
    *)    python3 scripts/schema-mutations.py "$MIG" "$m" "$WORK/$m.sql" || { echo "MUTATION $m: PATTERN NOT FOUND"; return 2; }; first="$WORK/$m.sql"; second="$KC" ;;
  esac
  docker run -d --name "$name" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
  for _ in $(seq 1 90); do docker exec "$name" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
  sleep 8
  admin() { docker exec -i -e PGPASSWORD=test-only "$name" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
  pgsql() { docker exec -i "$name" psql -U postgres -X -v ON_ERROR_STOP=1 "$@"; }
  if ! admin < supabase/tests/local-stubs.sql >"$out" 2>&1; then echo "MUTATION $m: SETUP FAILED (stand-in storage schema): $(grep -m1 ERROR "$out" | cut -c1-120)"; docker rm -f "$name" >/dev/null; return 2; fi
  case "$mode" in
    B) admin < supabase/tests/preexisting-objects.sql >"$out" 2>&1 || { echo "MUTATION $m: SETUP FAILED (pre-existing objects): $(grep -m1 ERROR "$out" | cut -c1-120)"; docker rm -f "$name" >/dev/null; return 2; } ;;
    D) echo "insert into storage.buckets (id, name, public) values ('books', 'books', true);" | admin >"$out" 2>&1 || { echo "MUTATION $m: SETUP FAILED (public bucket)"; docker rm -f "$name" >/dev/null; return 2; } ;;
    C) snap="create schema pre_check; create table pre_check.snap (k text primary key, v text);
insert into pre_check.snap select 'extensions', string_agg(extname || ':' || extnamespace::regnamespace::text, ',' order by extname) from pg_extension;
grant usage on schema pre_check to postgres; grant select on pre_check.snap to postgres;"
       echo "$snap" | admin >"$out" 2>&1 || { echo "MUTATION $m: SETUP FAILED (snapshot)"; docker rm -f "$name" >/dev/null; return 2; }
       python3 - "$WORK/$m.sql" <<'PY'
import sys
p = sys.argv[1]; src = open(p).read(); mk = "-- 11. Storage"
assert src.count(mk) == 1
open(p, "w").write(src.replace(mk, "select 1 / 0; -- injected failure\n" + mk))
PY
       ;;
  esac
  exp=$(python3 scripts/schema-mutations.py setup-error "$m")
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
    E) if scripts/storage-rule-variants.sh "$name" "$WORK/$m.sql" >"$out" 2>&1; then
         echo "MUTATION $m: NOT CAUGHT (every differing storage rule was still refused)"; docker rm -f "$name" >/dev/null; return 1
       fi
       echo "MUTATION $m: caught -> $(grep -m1 'NOT REFUSED' "$out" | cut -c1-170)"; docker rm -f "$name" >/dev/null; return 0 ;;
    *) if ! docker exec -i "$name" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$first" >"$out" 2>&1; then
         err=$(grep -m1 '^ERROR' "$out" | sed 's/^ERROR:  //')
         if [ -n "$exp" ] && [ "$err" = "$exp" ]; then
           echo "MUTATION $m: refused at setup (expected) -> $err"
         else
           echo "MUTATION $m: UNEXPECTED SETUP ERROR: ${err:-no error text} (expected: ${exp:-it to apply})"
         fi
         docker rm -f "$name" >/dev/null; return 0
       fi
       if [ -n "$exp" ]; then echo "MUTATION $m: EXPECTED SETUP REFUSAL MISSING (the file applied; wanted: $exp)"; docker rm -f "$name" >/dev/null; return 1; fi
       # the second migration (key check limit) goes on top; any setup error there is a problem of the run, not a caught mistake
       if ! docker exec -i "$name" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$second" >"$out.2" 2>&1; then
         echo "MUTATION $m: UNEXPECTED SETUP ERROR: $(grep -m1 '^ERROR' "$out.2" | sed 's/^ERROR:  //') (expected: it to apply)"; docker rm -f "$name" >/dev/null; return 0
       fi
       # the third migration (the "cards are due" timer) goes on top; any setup error there is a problem of the run too
       if ! docker exec -i "$name" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$third" >"$out.3" 2>&1; then
         echo "MUTATION $m: UNEXPECTED SETUP ERROR: $(grep -m1 '^ERROR' "$out.3" | sed 's/^ERROR:  //') (expected: it to apply)"; docker rm -f "$name" >/dev/null; return 0
       fi
       for later in $laters; do
         if ! docker exec -i "$name" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$later" >"$out.4" 2>&1; then
           echo "MUTATION $m: UNEXPECTED SETUP ERROR: $(grep -m1 '^ERROR' "$out.4" | sed 's/^ERROR:  //') (expected: $later to apply)"; docker rm -f "$name" >/dev/null; return 0
         fi
       done
       # the warning about OTHER rules on storage.objects: none on an empty database; on a database that has one, it is named, and ours are not
       if [ "$mode" = A ] && grep -q "storage.objects has another rule" "$out"; then
         echo "MUTATION $m: caught -> a warning about other storage rules on an empty database"; docker rm -f "$name" >/dev/null; return 0
       fi
       if [ "$mode" = B ] && { ! grep -q 'storage.objects has another rule "some_other_app_rule"' "$out" || grep -q 'storage.objects has another rule "books_own_folder_' "$out"; }; then
         echo "MUTATION $m: caught -> the other storage rule was not reported, or ours was"; docker rm -f "$name" >/dev/null; return 0
       fi
       if [ "$mode" = B ] && ! pgsql < supabase/tests/preexisting-objects.check.sql >"$out" 2>&1; then
         echo "MUTATION $m: caught -> $(grep -m1 -E '^ERROR' "$out" | cut -c1-170)"; docker rm -f "$name" >/dev/null; return 0
       fi
       if pgsql < supabase/tests/ulm_schema.test.sql >"$out" 2>&1; then
         # the sequential tests passed: a mistake in the second migration may still show when many callers come at once
         case "$m" in kc_*) if ! scripts/key-check-parallel.sh "$name" >"$out" 2>&1; then
              echo "MUTATION $m: caught -> $(grep -m1 -E '^ERROR' "$out" | cut -c1-170)"; docker rm -f "$name" >/dev/null; return 0
            fi ;;
         dt_dev_*) if ! scripts/device-limit-parallel.sh "$name" >"$out" 2>&1; then
              echo "MUTATION $m: caught -> $(grep -m1 -E '^ERROR' "$out" | cut -c1-170)"; docker rm -f "$name" >/dev/null; return 0
            fi ;; esac
         echo "MUTATION $m: NOT CAUGHT (tests still pass)"; docker rm -f "$name" >/dev/null; return 1
       fi ;;
  esac
  echo "MUTATION $m: caught -> $(grep -m1 -E '^ERROR' "$out" | cut -c1-170)"
  docker rm -f "$name" >/dev/null; return 0
}
# the control: with NOTHING planted the tests must pass, applied the same way; otherwise every mistake would look "caught" for the wrong reason
control() {
  local name="ulm-mut-$RUNID-control" out="$WORK/control.log" f
  docker run -d --name "$name" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
  for _ in $(seq 1 90); do docker exec "$name" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
  sleep 8
  docker exec -i -e PGPASSWORD=test-only "$name" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 < supabase/tests/local-stubs.sql >"$out" 2>&1 || return 1
  for f in "$MIG" "$KC" "$DT" $LATER supabase/tests/ulm_schema.test.sql; do
    docker exec -i "$name" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$f" >"$out" 2>&1 || { echo "control: $f: $(grep -m1 ERROR "$out" | cut -c1-200)"; docker rm -f "$name" >/dev/null; return 1; }
  done
  docker rm -f "$name" >/dev/null
}
control || { echo "MUTATION RUN FAILED: the clean run (nothing planted) does not pass"; exit 1; }
echo "clean run (nothing planted): passes"
export -f run_one; export MIG KC DT RK LATER WORK IMAGE RUNID
# (ULM_ONLY="name1 name2" runs just those, for a quick local try)
{ if [ -n "${ULM_ONLY:-}" ]; then printf '%s\n' $ULM_ONLY; else python3 scripts/schema-mutations.py list; fi; } > "$WORK/names.txt"
xargs -P4 -I{} bash -c 'run_one {}' < "$WORK/names.txt" | sort | tee "$WORK/summary.txt"
if scripts/check-mutation-summary.sh "$WORK/names.txt" "$WORK/summary.txt"; then
  echo "ALL MUTATIONS CAUGHT ($(grep -c 'refused at setup (expected)' "$WORK/summary.txt") of them refused while applying, as listed in SETUP_REFUSED)"
else
  echo "MUTATION RUN FAILED"; exit 1
fi
