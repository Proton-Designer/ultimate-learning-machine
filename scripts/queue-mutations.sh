#!/bin/bash
# Planted mistakes for who can read what through the review queue (database file 20261203001400): break ONE rule and confirm a test FAILS. They need the
# database stack, so they run only inside scripts/test-promotions.sh:
#   ULM_PR_QUEUE_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh
# The clean run must pass first. Every plant must be found exactly once. The real file is applied again after each one.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
[ -n "${ULM_PR_DB_CONTAINER:-}" ] || { echo "run through scripts/test-promotions.sh"; exit 2; }
MIG=supabase/migrations/20261203001400_session_queue_new_order.sql
PLANTED=$(mktemp)
trap 'rm -f "$PLANTED"' EXIT
bad=0; n=0
run_tests() { npx vitest run --config vitest.promotions.config.ts --reporter=verbose integration-promotions/queue-order.itest.ts 2>&1; }
apply() { docker exec -i "$ULM_PR_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1; }
plant() { # name old new : the database file with ONE change, applied to the running database
  n=$((n + 1))
  python3 - "$MIG" "$PLANTED" "$2" "$3" <<'PY' || { echo "PLANT $1: PATTERN NOT FOUND (or found more than once)"; bad=$((bad + 1)); return; }
import sys
src, dst, old, new = sys.argv[1:5]
s = open(src).read()
if s.count(old) != 1:
    sys.exit(1)
open(dst, "w").write(s.replace(old, new, 1))
PY
  apply < "$PLANTED" >/dev/null 2>&1 || { echo "PLANT $1: THE PLANTED FILE DID NOT APPLY"; bad=$((bad + 1)); apply < "$MIG" >/dev/null 2>&1; return; }
  out=$(run_tests); rc=$?
  restored=$(apply < "$MIG" 2>&1) || { echo "PLANT $1: COULD NOT RESTORE"; echo "$restored" | tail -5; exit 1; }
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-170)
  if [ "$rc" -eq 0 ]; then echo "PLANT $1: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1: RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$out" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1: caught -> $first"; fi
}
out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -25; exit 1; }
echo "clean run: passes"
# the caller's own rights: with the owner's rights the row rules and the connector rule would not hold inside
plant owners_rights "  language plpgsql
  as \$\$" "  language plpgsql
  security definer set search_path to 'public', 'pg_temp'
  as \$\$"
# whose new cards: shown where no row rule applies
plant anyones_new_cards "    where cs.user_id = caller and cs.state = 'new' and p_limit_new > 0" "    where cs.state = 'new' and p_limit_new > 0"
# The filters by user on rankings and links are not planted: a row can only name an idea of its own person (foreign keys on (user_id, ...)), so removing them
# changes nothing that can be seen.
echo "queue plants: $n planted, $bad not caught"
[ "$bad" -eq 0 ]
