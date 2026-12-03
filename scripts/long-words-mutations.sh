#!/bin/bash
# Planted mistakes for "long unbroken words wrap on a phone": take ONE wrapping class away (the file is restored from a saved copy after each run) and confirm a
# test FAILS. No Docker. The clean run must pass first.
#   agent-job test -- scripts/long-words-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(components/__tests__/long-words.test.tsx components/self-mastery/session/__tests__/retrieval-session-overlay.test.tsx components/self-mastery/__tests__/self-mastery-library.test.tsx components/self-mastery/__tests__/skill-tree.test.tsx)
bad=0; n=0
ORIG=$(mktemp)
CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap restore EXIT
trap 'exit 130' INT TERM
run_tests() { npx vitest run "${UNIT[@]}" 2>&1; }

plant() { # name file old new
  local name="$1" file="$2" old="$3" new="$4"
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  n=$((n + 1))
  cp "$file" "$ORIG"
  CUR="$file"
  if ! python3 - "$file" "$old" "$new" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) < 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); restore; return; fi
  out=$(run_tests); rc=$?
  restore
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '×' | cut -c1-150)"; fi
}

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run: passes"

W=' [overflow-wrap:anywhere]'
plant lesson_card "components/self-mastery/lesson-card.tsx" "bg-card p-5$W\">" 'bg-card p-5 break-words">'
plant check_in "components/promotions/verdict-card.tsx" "p-4$W\" data-testid=\"verdict-card\"" 'p-4" data-testid="verdict-card"'
plant explain_it_back "components/self-mastery/teach-back-panel.tsx" "bg-card p-4$W\">" 'bg-card p-4 break-words">'
plant feed_idea "components/feed/feed-screen.tsx" "bg-card p-5$W sm:p-8\" data-testid=\"feed-lesson\"" 'bg-card p-5 sm:p-8" data-testid="feed-lesson"'
plant feed_question "components/feed/feed-screen.tsx" "bg-card p-5$W sm:p-8\" data-testid=\"feed-quiz\"" 'bg-card p-5 sm:p-8" data-testid="feed-quiz"'
plant review_card "components/self-mastery/session/retrieval-session-overlay.tsx" "flex w-full max-w-xl flex-col gap-4$W\">" 'flex w-full max-w-xl flex-col gap-4">'
plant reader_page "components/reader/page-view.tsx" "leading-[1.75]$W\"" 'leading-[1.75]"'
plant every_dialog "components/ui/dialog.tsx" "outline-none$W sm:max-w-sm" 'outline-none sm:max-w-sm'
plant failed_book "components/self-mastery/self-mastery-library.tsx" "text-muted-foreground$W\" data-testid=\"book-error\"" 'text-muted-foreground" data-testid="book-error"'
plant concept_source_link "components/self-mastery/concept-map.tsx" "underline underline-offset-4$W\">" 'underline underline-offset-4">'
echo "$n planted, $bad not caught"
[ $bad -eq 0 ]
