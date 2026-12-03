#!/bin/bash
# Planted mistakes for the Feed (card F1): break ONE rule in the code (the file is restored from a saved copy after each run) and confirm a test FAILS.
# "unit" plants run the unit tests (no Docker); "stack" plants run the two-person database test of the feed and need the stack, so they run only inside
# scripts/test-promotions.sh with ULM_PR_FEED_MUTATIONS=1 (ULM_PR_DB_CONTAINER set). The clean runs must pass first.
#   agent-job test -- scripts/feed-mutations.sh                               unit plants
#   ULM_PR_FEED_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh      stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/feed components/feed components/shell "app/(app)/feed" lib/auth __tests__)
STACK=(integration-promotions/feed.itest.ts)
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi
bad=0; n=0
ORIG=$(mktemp)

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts "${STACK[@]}" 2>&1
  else npx vitest run "${UNIT[@]}" 2>&1; fi
}

plant() { # name file old new
  local name="$1" file="$2" old="$3" new="$4"
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  n=$((n + 1))
  cp "$file" "$ORIG"
  if ! python3 - "$file" "$old" "$new" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) < 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); cp "$ORIG" "$file"; return; fi
  out=$(run_tests); rc=$?
  cp "$ORIG" "$file"
  if [ $rc -eq 0 ]; then echo "PLANT $name ($MODE): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name ($MODE): caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-150)"; fi
}

BF=lib/self-mastery/feed/build-feed.ts
FS=components/feed/feed-screen.tsx
FA="app/(app)/feed/actions.ts"
FP="app/(app)/feed/page.tsx"
NAV=components/shell/app-nav.tsx

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -20; exit 1; }
echo "clean run ($MODE): passes"

if [ "$MODE" = stack ]; then
  # the feed's reads against the real database (the unit plants cover each filter's text; here: the rows really left out)
  plant st_lessons_unselected_shown "$BF" '    .not("rank", "is", null)
' ''
  # NOT planted here on purpose (equivalent on a real database): the `.is("books.deleted_at", null)` filter of the lessons (the embedded books rows are already cut by the
  # books row rule, so the filter is a second layer; the unit plant lessons_hidden_filter_removed covers its text), and `limitNew: 0` alone / the reason filter alone (each is
  # a second layer for the other; the combined plant below removes both).
  plant st_lessons_unfinished_book_shown "$BF" '    .eq("books.status", "ready")
' ''
  plant st_quiz_warm_up_dropped "$BF" 'e.reason === "due" || e.reason === "warm_up"' 'e.reason === "due"'
  plant st_quiz_new_cards_reach_the_feed "$BF" '{ limitDue: FEED_MAX_QUIZZES, limitNew: 0 });
  const due = entries.filter((e) => e.reason === "due" || e.reason === "warm_up")' '{ limitDue: FEED_MAX_QUIZZES, limitNew: 5 });
  const due = entries.filter(() => true)'
  echo "stack plants: $n planted, $bad not caught"
  [ $bad -eq 0 ]; exit $?
fi

# ---- unit: the order of the feed -----------------------------------------------------------------------------------------------------
plant quiz_every_third "$BF" 'export const QUIZ_EVERY = 4;' 'export const QUIZ_EVERY = 3;'
plant quiz_turn_off_by_one "$BF" 'out.length % every === every - 1' 'out.length % every === every'
plant quiz_rest_not_appended "$BF" '    else out.push(quizzes[q++]);' '    else break;'
plant lessons_rest_dropped "$BF" '    else if (l < lessons.length) out.push(lessons[l++]);' '    else if (false) out.push(lessons[l++]);'
# ---- unit: what is read ----------------------------------------------------------------------------------------------------------------
plant lessons_user_filter_removed "$BF" '    .eq("user_id", userId)
' ''
plant lessons_rank_filter_removed "$BF" '    .not("rank", "is", null)
' ''
plant lessons_hidden_filter_removed "$BF" '    .is("books.deleted_at", null)
' ''
plant lessons_ready_filter_removed "$BF" '    .eq("books.status", "ready")
' ''
plant lessons_limit_removed "$BF" '    .limit(FEED_MAX_LESSONS);' '    .limit(100000);'
plant quiz_warm_up_dropped "$BF" 'e.reason === "due" || e.reason === "warm_up"' 'e.reason === "due"'
plant quiz_new_cards_asked "$BF" 'limitDue: FEED_MAX_QUIZZES, limitNew: 0' 'limitNew: 5, limitDue: FEED_MAX_QUIZZES'
plant quiz_new_entries_kept "$BF" 'e.reason === "due" || e.reason === "warm_up"' 'true'
plant quiz_answer_in_prompt_fetch "$BF" 'return cards.map((c) => ({ kind: "quiz", cardId: c.id, lessonId: c.lessonId, prompt: c.prompt }));' 'return cards.map((c) => ({ kind: "quiz", cardId: c.id, lessonId: c.lessonId, prompt: c.prompt, answer: (c as unknown as { answer: string }).answer }));'
# ---- unit: the screen ------------------------------------------------------------------------------------------------------------------
plant moving_opens_session "$FS" '      el.scrollTo({ top: clamped' '      void startFeedSession();
      el.scrollTo({ top: clamped'
plant session_not_reused "$FS" '    if (!sessionPromise.current) {' '    if (true) {'
plant rating_missed_is_two "$FS" '{ value: 1, label: "Missed it"' '{ value: 2, label: "Missed it"'
plant failed_save_says_saved "$FS" '      setPhase("revealed");
      setMessage("Your answer could not be saved. The card is unchanged. Try again.");' '      setPhase("saved");'
plant failed_save_raw_error "$FS" '    } catch {
      // never the raw error text' '    } catch (e) {
      setMessage(String(e));
      // never the raw error text'
plant timeout_offers_second_try "$FS" '    } else if (out.failure === "timeout") {' '    } else if (false) {'
plant late_answer_ignored "$FS" '          if (late.ok) {' '          if (false) {'
plant timeout_message_says_not_saved "$FS" "Your answer may or may not have been saved." "Your answer was not saved."
plant elapsed_helper_uncapped_zero "$FS" 'Math.max(0, Math.min(MAX_ELAPSED_MS, now - (shownAt ?? now)))' 'Math.min(MAX_ELAPSED_MS, now - (shownAt ?? now))'
plant offline_show_answer_enabled "$FS" 'disabled={!online || phase === "revealing"}' 'disabled={phase === "revealing"}'
plant offline_rating_enabled "$FS" 'disabled={!online || phase === "saving"}' 'disabled={phase === "saving"}'
plant key_on_button_moves_feed "$FS" '    if (e.target !== e.currentTarget) return;
' ''
plant arrow_up_goes_down "$FS" '} else if (e.key === "ArrowUp" || e.key === "PageUp") {
      e.preventDefault();
      goTo(index - 1);' '} else if (e.key === "ArrowUp" || e.key === "PageUp") {
      e.preventDefault();
      goTo(index + 1);'
plant rated_twice_allowed "$FS" '{phase === "revealed" || phase === "saving" ? (' '{phase === "revealed" || phase === "saving" || phase === "saved" ? ('
plant answer_shown_before_asking "$FS" 'const [phase, setPhase] = useState<QuizPhase>("asking");' 'const [phase, setPhase] = useState<QuizPhase>("revealed");'
plant empty_state_missing "$FS" '  if (items.length === 0) {' '  if (false) {'
plant elapsed_not_capped "$FS" 'Math.max(0, Math.min(MAX_ELAPSED_MS, now - (shownAt ?? now)))' 'Math.max(0, now - (shownAt ?? now))'
# ---- unit: the session, the page, the navigation ---------------------------------------------------------------------------------------
plant session_date_from_browser_zone "$FA" 'profile?.timezone ?? "UTC"' '"UTC"'
plant session_other_person_not_refused "$FA" '  if (session.userId !== userId) throw new Error("startFeedSession: the session is not this person'"'"'s");
' ''
plant page_without_session_check "$FP" '  const user = await requirePageUser();' '  const user = { id: "" };'
plant nav_without_feed "$NAV" '  { href: "/feed", label: "Feed", icon: GalleryVertical },
' ''
echo "unit plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
