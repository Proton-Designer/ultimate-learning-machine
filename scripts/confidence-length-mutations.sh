#!/bin/bash
# Planted mistakes for card F15 (sure-but-missed list, lesson reading time, "no cards due" words): break ONE rule (the file is restored from a saved copy, also when the run is stopped) and
# confirm a test FAILS. Unit tests only (no Docker). The clean run must pass first.
#   agent-job test -- scripts/confidence-length-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/__tests__/reading-time.test.ts lib/self-mastery/__tests__/get-sure-misses.test.ts lib/self-mastery/weak-spots/__tests__/rule.test.ts components/self-mastery/__tests__/calibration-card.test.tsx components/self-mastery/__tests__/lesson-card-time.test.tsx components/self-mastery/session/__tests__ "app/(app)/__tests__/pages.test.tsx" "app/(app)/personal/__tests__/self-mastery-session-actions.test.ts")
bad=0; n=0
ORIG=$(mktemp); CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap restore EXIT
trap 'exit 130' INT TERM

plant() { # name file old new
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$1,"* ]]; then return; fi
  n=$((n + 1))
  cp "$2" "$ORIG" || { echo "PLANT $1: COULD NOT SAVE THE FILE (disk full?)"; exit 2; }
  CUR="$2"
  if ! python3 - "$2" "$3" "$4" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) < 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $1: PATTERN NOT FOUND"; bad=$((bad + 1)); restore; return; fi
  out=$(npx vitest run "${UNIT[@]}" --reporter=verbose 2>&1); rc=$?
  restore
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-150)
  if [ $rc -eq 0 ]; then echo "PLANT $1: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1: RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$out" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1: caught -> $first"; fi
}

out=$(npx vitest run "${UNIT[@]}" 2>&1) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run: passes"
R=lib/self-mastery/weak-spots/rule.ts
C=components/self-mastery/calibration-card.tsx
P="app/(app)/review/page.tsx"
G=lib/self-mastery/get-sure-misses.ts
T=lib/self-mastery/reading-time.ts
L=components/self-mastery/lesson-card.tsx
O=components/self-mastery/own-example.tsx
E=components/self-mastery/session/session-entry-card.tsx
V=components/self-mastery/session/retrieval-session-overlay.tsx
S="app/(app)/personal/self-mastery-session-actions.ts"
plant sure_any_weak_spot "$R" 'spots.filter((s) => s.lastSureMissAt !== null)' 'spots.filter(() => true)'
plant sure_oldest_first "$R" 'Date.parse(b.lastSureMissAt!) - Date.parse(a.lastSureMissAt!)' 'Date.parse(a.lastSureMissAt!) - Date.parse(b.lastSureMissAt!)'
plant sure_ordered_by_any_miss "$R" 'Date.parse(b.lastSureMissAt!) - Date.parse(a.lastSureMissAt!)' 'Date.parse(b.lastMissAt) - Date.parse(a.lastMissAt)'
plant sure_dated_by_the_older_one "$R" 'misses.find((a) => a.sure)?.at' '[...misses].reverse().find((a) => a.sure)?.at'
plant sure_not_capped "$R" 'shown: all.slice(0, SURE_SHOWN)' 'shown: all'
plant sure_total_capped "$R" 'total: all.length }' 'total: Math.min(all.length, SURE_SHOWN) }'
plant sure_read_in_utc "$G" 'profile?.timezone ?? "UTC"' '"UTC"'
plant sure_failed_as_none "$P" 'getSureMisses().catch(() => null)' 'getSureMisses().catch(() => ({ shown: [], total: 0 }))'
plant sure_failure_breaks_page "$P" 'getSureMisses().catch(() => null)' 'getSureMisses()'
plant card_hidden_without_comparison "$P" '{dueSummary?.hasBooks ? <CalibrationCard' '{calibration ? <CalibrationCard'
plant list_only_with_history "$C" '      <SureAndMissed sure={sure} />' '      {verdict && verdict.status !== "insufficient_data" ? <SureAndMissed sure={sure} /> : null}'
plant list_wrong_lesson "$C" '#lesson-${s.lessonId}' ''
plant no_way_to_all "$C" 'href="/review/weak-spots"' 'href="/review"'
plant only_some_not_said "$C" 'sure.total > sure.shown.length ?' 'false ?'
plant sure_claimed_from_too_few "$C" 'if (!sure || sure.belowMinimum || sure.actualCorrectRate === null) return TOO_FEW_SURE;' 'if (!sure || sure.actualCorrectRate === null) return TOO_FEW_SURE;'
plant comparison_failure_silent "$C" '<p className="text-sm text-muted-foreground">{COMPARE_FAILED}</p>' 'null'
plant time_without_quote "$L" 'lesson.provenanceQuote, mine,' 'mine,'
plant time_without_own_example "$L" 'lesson.provenanceQuote, mine,' 'lesson.provenanceQuote,'
plant time_new_example_not_counted "$L" ' onShown={setMine}' ''
plant time_removed_example_counted "$O" '    else show(null);' '    else setExample(null);'
plant time_counts_signs "$T" '/[\p{L}\p{N}]/u.test(w)' 'w !== ""'
plant time_faster_reader "$T" 'WORDS_PER_MINUTE = 200' 'WORDS_PER_MINUTE = 300'
plant time_zero_minutes "$T" 'minutes < 1 ?' 'false ?'
plant time_rounded_up "$T" 'Math.round(words / WORDS_PER_MINUTE)' 'Math.ceil(words / WORDS_PER_MINUTE)'
plant box_says_nothing_due "$E" ': "No cards due today";' ': "Nothing due today";'
plant allowance_says_done "$E" '? "Cards done for today"' '? "Done for today"'
plant empty_session_says_nothing "$V" '"No cards due today."' '"Nothing due today."'
plant tomorrow_says_nothing "$V" '"No cards due tomorrow yet."' '"Nothing due tomorrow yet."'
plant failed_book_count_as_empty "$S" 'hasBooks: error ? true : (count ?? 0) > 0' 'hasBooks: (count ?? 0) > 0'
echo "planted mistakes: $n planted, $bad not caught"
[ $bad -eq 0 ]
