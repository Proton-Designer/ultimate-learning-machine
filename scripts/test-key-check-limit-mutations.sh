#!/usr/bin/env bash
# Shows the key-check limit tests have teeth: for each planted mistake, break ONE thing in a throwaway COPY of the
# migration and confirm supabase/tests/key_check_limit.test.sql FAILS. The real migration is never changed. Local Docker only.
#   agent-job test -- scripts/test-key-check-limit-mutations.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
IMAGE="${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}"
MIG=supabase/migrations/20261202000100_key_check_limit.sql
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"; for c in $(docker ps -aq --filter "name=ulm-kcm-$$-"); do docker rm -f "$c" >/dev/null 2>&1; done' EXIT

# name | text to find | replacement, or (nothing) to delete the text  (each text must be found exactly in the migration, or the run fails)
MUTATIONS=(
  "limit_one_too_high|v_max constant integer := 10;|v_max constant integer := 11;"
  "limit_one_too_low|v_max constant integer := 10;|v_max constant integer := 9;"
  "window_ignored|and attempted_at > now() - v_window;|;"
  "no_caller_check|  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
|(nothing)"
  "anon_may_call|grant execute on function public.consume_key_check() to authenticated;|grant execute on function public.consume_key_check() to authenticated, anon;"
  "table_left_open|revoke all on public.key_check_attempts from anon, authenticated;|create policy open_all on public.key_check_attempts for all to authenticated using (true) with check (true);"
  "old_rows_kept|  delete from public.key_check_attempts where user_id = v_uid and attempted_at < now() - interval '1 day';
|(nothing)"
  "counts_everyone|  select count(*), min(attempted_at) into v_used, v_oldest
    from public.key_check_attempts
   where user_id = v_uid and|  select count(*), min(attempted_at) into v_used, v_oldest
    from public.key_check_attempts
   where true and"
)

bad=0
i=0
for m in "${MUTATIONS[@]}"; do
  i=$((i + 1))
  name="${m%%|*}"; rest="${m#*|}"; find="${rest%%|*}"; repl="${rest#*|}"
  [ "$repl" = "(nothing)" ] && repl=""
  python3 - "$MIG" "$WORK/$name.sql" "$find" "$repl" <<'PY' || { echo "MUTATION $name: PATTERN NOT FOUND"; bad=$((bad + 1)); continue; }
import sys
src = open(sys.argv[1]).read()
if src.count(sys.argv[3]) != 1:
    sys.exit(1)
open(sys.argv[2], "w").write(src.replace(sys.argv[3], sys.argv[4], 1))
PY
  c="ulm-kcm-$$-$i"
  docker run -d --name "$c" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
  for _ in $(seq 1 90); do docker exec "$c" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
  sleep 8
  if ! docker exec -i "$c" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$WORK/$name.sql" >"$WORK/$name.apply" 2>&1; then
    echo "MUTATION $name: SETUP FAILED: $(grep -m1 ERROR "$WORK/$name.apply" | cut -c1-140)"; bad=$((bad + 1)); docker rm -f "$c" >/dev/null; continue
  fi
  if docker exec -i "$c" psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/tests/key_check_limit.test.sql >"$WORK/$name.out" 2>&1; then
    echo "MUTATION $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else
    echo "MUTATION $name: caught -> $(grep -m1 -E '^ERROR' "$WORK/$name.out" | cut -c1-150)"
  fi
  docker rm -f "$c" >/dev/null
done
if [ "$bad" -eq 0 ]; then echo "ALL ${#MUTATIONS[@]} MISTAKES CAUGHT"; else echo "MUTATION RUN FAILED ($bad)"; exit 1; fi
