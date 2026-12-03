#!/bin/bash
# Planted mistakes for "the review screen schedules with the server's numbers": break ONE rule (the file is restored from a saved copy after each run) and
# confirm a test FAILS. "unit" plants run the unit and screen tests (no Docker); "stack" plants run the real screen against the local database, so they run
# only inside scripts/test-promotions.sh with ULM_PR_WEIGHTS_MUTATIONS=1. The clean run must pass first.
#   agent-job test -- scripts/review-weights-mutations.sh                        unit plants
#   ULM_PR_WEIGHTS_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh      stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(components/self-mastery/session lib/self-mastery/session/__tests__/build-session.test.ts)
STACK=(integration-promotions/review-weights.itest.ts)
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi
bad=0; n=0
ORIG=$(mktemp)
CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap restore EXIT
trap 'exit 130' INT TERM

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts --reporter=verbose "${STACK[@]}" 2>&1
  else npx vitest run --reporter=verbose "${UNIT[@]}" 2>&1; fi
}

# a run that fails without a failing test (a file that no longer loads, say) proves nothing
plant() { # name file old new [unit-only]
  local name="$1" file="$2" old="$3" new="$4"
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  if [ "$MODE" = stack ] && [ "${5:-}" = unit-only ]; then return; fi
  n=$((n + 1))
  cp "$file" "$ORIG"
  CUR="$file"
  if ! python3 - "$file" "$old" "$new" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) != 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $name: PATTERN NOT FOUND (or found more than once)"; bad=$((bad + 1)); restore; return; fi
  local out rc first
  out=$(run_tests); rc=$?
  restore
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-150)
  if [ $rc -eq 0 ]; then echo "PLANT $name ($MODE): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $name ($MODE): RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$out" | tail -8; bad=$((bad + 1))
  else echo "PLANT $name ($MODE): caught -> $first"; fi
}

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -25; exit 1; }
echo "clean run ($MODE): passes"

SCREEN=components/self-mastery/session/retrieval-session-overlay.tsx
BUILD=lib/self-mastery/session/build-session.ts
CALL='getScheduler(built.settings.desiredRetention, built.fsrsWeights ?? undefined)'
plant screen_without_weights "$SCREEN" "$CALL" 'getScheduler(built.settings.desiredRetention)'
plant screen_default_retention "$SCREEN" "$CALL" 'getScheduler(undefined, built.fsrsWeights ?? undefined)'
plant session_without_weights "$BUILD" 'fsrsWeights: fsrsWeights ?? null, overflowDueCount' 'fsrsWeights: null, overflowDueCount'
plant weights_of_the_wrong_row "$BUILD" '    getUserFsrsWeights(client, input.userId),' '    getUserFsrsWeights(client, session.id),'
plant weights_read_failure_hidden "$BUILD" '    getUserFsrsWeights(client, input.userId),' '    getUserFsrsWeights(client, input.userId).catch(() => undefined),' unit-only
plant weights_cut_short "$BUILD" 'fsrsWeights: fsrsWeights ?? null, overflowDueCount' 'fsrsWeights: fsrsWeights?.map((w) => Math.round(w * 10) / 10) ?? null, overflowDueCount'
echo "$MODE plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
