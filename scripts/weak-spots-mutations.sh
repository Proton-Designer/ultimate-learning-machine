#!/bin/bash
# Planted mistakes for weak spots and "drill these" (card F10): break ONE rule (the file is restored from a saved copy after each run) and confirm a test
# FAILS. "unit" plants run the unit and screen tests (no Docker); "stack" plants run the database test and need the stack, so they run only inside
# scripts/test-promotions.sh with ULM_PR_WEAK_MUTATIONS=1. The clean run must pass first.
#   agent-job test -- scripts/weak-spots-mutations.sh                          unit plants
#   ULM_PR_WEAK_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh       stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/weak-spots components/self-mastery/__tests__/weak-spots.test.tsx "app/(app)/__tests__/weak-spots-page.test.tsx" "app/(app)/__tests__/pages.test.tsx" "app/(app)/__tests__/signed-out.test.ts" components/self-mastery/session)
STACK=(integration-promotions/weak-spots.itest.ts)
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
plant() { # name file old new : unit
  [ "$MODE" = unit ] && one "$@"
  return 0
}
splant() { # name file old new : database
  [ "$MODE" = stack ] && one "$@"
  return 0
}
one() {
  local name="$1" file="$2" old="$3" new="$4"
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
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

RULE=lib/self-mastery/weak-spots/rule.ts
STORE=lib/self-mastery/weak-spots/store.ts
DRILL=lib/self-mastery/weak-spots/drill.ts
SCREEN=components/self-mastery/session/retrieval-session-overlay.tsx
VIEW=components/self-mastery/weak-spots-view.tsx
BUTTON=components/self-mastery/drill-button.tsx
PAGE='app/(app)/review/weak-spots/page.tsx'

# ---- the rule ----
plant window_of_six $RULE 'newest.slice(0, LOOK_BACK)' 'newest.slice(0, LOOK_BACK + 1)'
plant window_of_four $RULE 'newest.slice(0, LOOK_BACK)' 'newest.slice(0, LOOK_BACK - 1)'
plant one_miss_enough $RULE 'misses.length < MISSES_TO_LIST && !sureMiss' 'misses.length < 1 && !sureMiss'
plant sure_ignored $RULE 'misses.length < MISSES_TO_LIST && !sureMiss' 'misses.length < MISSES_TO_LIST'
plant sure_on_any_answer $RULE 'misses.some((a) => a.sure)' 'newest.some((a) => a.sure)'
plant same_day_takes_it_off $RULE 'day(a.at) > day(last.at)' 'day(a.at) >= day(last.at)'
plant never_leaves $RULE 'if (wellAfter.some((a) => day(a.at) > day(last.at))) return null;' ''
plant hard_is_well $RULE 'a.rating >= WELL_RATING' 'a.rating > MISS_RATING'
plant earlier_good_counts $RULE ' && Date.parse(a.at) > Date.parse(last.at)' ''
plant days_in_utc $RULE 'localDateString(new Date(iso), timezone)' 'localDateString(new Date(iso), "UTC")'
plant answers_as_they_come $RULE '[...answers].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))' '[...answers]'
plant oldest_miss_asked $RULE 'const last = misses[0];' 'const last = misses[misses.length - 1];'
plant waiting_listed_first $RULE 'Number(a.wellSinceMiss) - Number(b.wellSinceMiss) || ' ''
plant least_missed_first $RULE 'b.misses - a.misses' 'a.misses - b.misses'
# ---- reading ----
plant one_page_only $STORE 'if ((data ?? []).length < PAGE) return all;' 'return all;'
plant first_chunk_only $STORE 'for (const some of chunks(ids))' 'for (const some of chunks(ids).slice(0, 1))'
plant failed_read_as_empty $STORE '    if (error) throw error;
    all.push' '    if (error) return all;
    all.push'
plant misses_of_anyone $STORE '.select("card_id, confidence").eq("user_id", userId)' '.select("card_id, confidence")'
splant paused_card_answers_count $STORE '.is("suspended_at", null).in("lesson_id", some)' '.in("lesson_id", some)'
splant archived_idea_listed $STORE '.eq("status", "active").in("id", some)' '.in("id", some)'
# the database hides a binned book from its owner too: only the unit test's fake, without that rule, can show this one
plant binned_book_listed $STORE '.is("deleted_at", null).in("id", some)' '.in("id", some)'
splant unfinished_book_listed $STORE '.eq("status", "ready").is("deleted_at", null)' '.is("deleted_at", null)'
splant sure_not_read $STORE 'sure: r.confidence === "sure", at: r.reviewed_at' 'sure: false, at: r.reviewed_at'
# ---- the drill ----
splant drill_of_everything $DRILL 'spots.slice(0, DRILL_MAX)' 'spots'
splant drill_forgets_the_count $DRILL '.map((c) => ({ ...c, repsAtLoad: reps.get(c.id)! }))' ''
splant drill_without_method $DRILL '  await recordStudyMethods(client, session.id, methods);' ''
plant screen_saves_anyway $SCREEN 'if (currentCard.repsAtLoad !== undefined && ' 'if (false && '
splant screen_saves_anyway_db $SCREEN 'if (currentCard.repsAtLoad !== undefined && ' 'if (false && '
plant screen_stops_at_elsewhere $SCREEN '          advanceToNextCardOrInterstitial(false);
          return;' '          return;'
plant screen_silent_about_elsewhere $SCREEN '          setNotice({ text: ANSWERED_ELSEWHERE, signedOut: false });' ''
plant drill_loads_todays_queue $SCREEN '(drill ? loadDrillSession() : loadTodaysSession())' 'loadTodaysSession()'
plant drill_says_todays_words $SCREEN '(drill ? DRILL_LOAD_FAILED : LOAD_FAILED) : loaded.message' 'LOAD_FAILED : loaded.message'
plant drill_card_called_due $SCREEN '{drill ? "Weak spot" : ' '{false ? "Weak spot" : '
# ---- the page ----
plant failed_read_as_none $PAGE '    return <WeakSpotsFailed />;' '    return <WeakSpotsView spots={[]} />;'
plant page_in_utc $PAGE 'profile?.timezone ?? "UTC"' '"UTC"'
plant count_over_ten $VIEW 'count={Math.min(spots.length, DRILL_MAX)}' 'count={spots.length}'
plant sure_not_said $VIEW 'spot.sureMiss ? (' 'false ? ('
plant waiting_not_said $VIEW '{s.wellSinceMiss ? ' '{false ? '
plant offline_on $BUTTON 'disabled={!online}' 'disabled={false}'
plant closed_not_reread $BUTTON '          router.refresh();' ''
echo "$MODE plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
