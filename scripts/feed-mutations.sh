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
CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap restore EXIT
trap 'exit 130' INT TERM

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts "${STACK[@]}" 2>&1
  else npx vitest run "${UNIT[@]}" 2>&1; fi
}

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
  plant st_lessons_not_active_shown "$BF" '    .eq("status", "active")
' ''
  plant st_lessons_unfinished_book_shown "$BF" '      .is("books.deleted_at", null)
      .eq("books.status", "ready");' '      .is("books.deleted_at", null);'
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
plant lessons_status_filter_removed "$BF" '    .eq("status", "active")
' ''
plant lessons_hidden_filter_removed "$BF" '    .is("books.deleted_at", null)
' ''
plant lessons_ready_filter_removed "$BF" '      .is("books.deleted_at", null)
      .eq("books.status", "ready");' '      .is("books.deleted_at", null);'
plant lessons_limit_removed "$BF" '.order("rank", { ascending: true }).limit(FEED_MAX_LESSONS);' '.order("rank", { ascending: true }).limit(100000);'
plant quiz_warm_up_dropped "$BF" 'e.reason === "due" || e.reason === "warm_up"' 'e.reason === "due"'
plant quiz_new_cards_asked "$BF" 'limitDue: FEED_MAX_QUIZZES, limitNew: 0' 'limitNew: 5, limitDue: FEED_MAX_QUIZZES'
plant quiz_new_entries_kept "$BF" 'e.reason === "due" || e.reason === "warm_up"' 'true'
plant moving_opens_session "$FS" '      el.scrollTo({ top: clamped' '      void startFeedSession();
      el.scrollTo({ top: clamped'
plant session_not_reused "$FS" '    if (!sessionPromise.current) {' '    if (true) {'
plant rating_missed_is_two "$FS" '{ value: 1, label: "Missed it"' '{ value: 2, label: "Missed it"'
plant late_answer_ignored "$FS" '          if (late.ok) {' '          if (false) {'
plant quiz_card_spread_into_feed "$BF" 'return cards.map((c) => ({ kind: "quiz", cardId: c.id,' 'return cards.map((c) => ({ ...c, kind: "quiz", cardId: c.id,'
plant failed_reveal_silent "$FS" '      setPhase("asking");
      setMessage(out.message);' '      setPhase("asking");'
plant list_follows_refreshed_data "$FS" '  const [items] = useState(loaded);' '  const items = loaded;'
plant card_not_containing_block "$FS" 'className="relative flex h-[calc(100dvh-9rem)]' 'className="flex h-[calc(100dvh-9rem)]'
# a second try is offered only when the grade was never sent (lead's review of F1)
plant sent_failure_offers_retry "$FS" '    if (sent) {' '    if (sent && out.failure === "timeout") {'
plant sent_never_marked "$FS" '        sent = true;
' ''
plant sent_marked_before_session "$FS" '        const sessionId = await getSessionId();' '        sent = true;
        const sessionId = await getSessionId();'
plant given_up_try_still_sends "$FS" '        if (abandoned) throw new Error("this try was given up before the grade was sent");
' ''
plant given_up_never_marked "$FS" '    abandoned = true;
' ''
plant unsure_words_claim_not_saved "$FS" '          : "Your answer may or may not have been saved. Check' '          : "Your answer was not saved. Check'
plant not_sent_failure_says_saved "$FS" '      setPhase("revealed");
      setMessage(
' '      setPhase("saved");
      setMessage(
'
plant sign_in_link_missing "$FS" '      {signedOut ? (' '      {false ? ('
plant reveal_signed_out_no_link "$FS" '      setSignedOut(out.failure === "signed_out");
      return;' '      return;'
plant rating_signed_out_no_link "$FS" '    abandoned = true;
    setSignedOut(out.failure === "signed_out");' '    abandoned = true;'
plant offline_show_answer_enabled "$FS" 'disabled={!online || phase === "revealing" || loadingChoices || sure === null}' 'disabled={phase === "revealing" || loadingChoices || sure === null}'
plant offline_choices_enabled "$FS" 'disabled={!online || phase === "revealing" || sure === null}' 'disabled={phase === "revealing" || sure === null}'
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
