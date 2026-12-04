#!/bin/bash
# Planted mistakes for a book's final test (card F7): break ONE rule and confirm a test FAILS (a run that fails without a failing test does not count).
# "unit" plants run the unit tests (no Docker); "stack" plants change the database of the running stack and run the two-person database test, so they run
# only inside scripts/test-promotions.sh with ULM_PR_TEST_MUTATIONS=1. The clean run must pass first. Files are restored from saved copies.
#   agent-job test -- scripts/book-test-mutations.sh                           unit plants
#   ULM_PR_TEST_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh      stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/book-test components/self-mastery/__tests__/book-test.test.tsx components/self-mastery/__tests__/self-mastery-library.test.tsx "app/(app)/library/__tests__/book-test-actions.test.ts" "app/(app)/__tests__/signed-out.test.ts")
STACK=(integration-promotions/book-test.itest.ts)
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi
bad=0; n=0
ORIG=$(mktemp); PLANTED=$(mktemp)
CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap 'restore; rm -f "$ORIG" "$PLANTED"' EXIT
trap 'exit 130' INT TERM

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts "${STACK[@]}" 2>&1
  else npx vitest run "${UNIT[@]}" 2>&1; fi
}
change() { # from-file to-file old new
  python3 - "$@" <<'PY'
import sys
src, dst, old, new = sys.argv[1:5]
s = open(src).read()
if s.count(old) < 1:
    sys.exit(1)
open(dst, "w").write(s.replace(old, new, 1))
PY
}
verdict() { # name rc output
  local first
  first=$(echo "$3" | grep -m1 -E '×' | cut -c1-170)
  if [ "$2" -eq 0 ]; then echo "PLANT $1 ($MODE): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1 ($MODE): RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$3" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1 ($MODE): caught -> $first"; fi
}
wanted() { [ -z "${ONLY:-}" ] || [[ ",$ONLY," == *",$1,"* ]]; }
plant() { # name file old new
  wanted "$1" || return 0
  n=$((n + 1)); cp "$2" "$ORIG"; CUR="$2"
  if ! change "$ORIG" "$2" "$3" "$4"; then echo "PLANT $1: PATTERN NOT FOUND"; bad=$((bad + 1)); restore; return; fi
  out=$(run_tests); rc=$?; restore
  verdict "$1" $rc "$out"
}

MIG=supabase/migrations/20261203000400_book_tests.sql
# the answer function as it is now: file 000400 puts its own back, so this one is applied after it every time
ANS=supabase/migrations/20261203001600_test_answer_confidence.sql
STORE=lib/self-mastery/book-test/store.ts
ANSWER=lib/self-mastery/book-test/answer.ts
FORBOOK=lib/self-mastery/book-test/for-book.ts
ACT="app/(app)/library/[bookId]/test-actions.ts"
CARDV=components/self-mastery/book-test-card.tsx
START=components/self-mastery/start-test-button.tsx
RUNNER=components/self-mastery/book-test-runner.tsx
VIEW=components/self-mastery/book-test-view.tsx
LIB=components/self-mastery/self-mastery-library.tsx

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -25; exit 1; }
echo "clean run ($MODE): passes"

if [ "$MODE" = stack ]; then
  apply() { docker exec -i "$ULM_PR_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1; }
  fileplant() { # name old new : the database file with ONE change, applied to the running database; the real file is applied again afterwards
    wanted "$1" || return 0
    n=$((n + 1))
    if ! change "$MIG" "$PLANTED" "$2" "$3"; then echo "PLANT $1: PATTERN NOT FOUND"; bad=$((bad + 1)); return; fi
    cat "$PLANTED" "$ANS" | apply >/dev/null 2>&1 || { echo "PLANT $1: THE PLANTED FILE DID NOT APPLY"; bad=$((bad + 1)); cat "$MIG" "$ANS" | apply >/dev/null 2>&1; return; }
    out=$(run_tests); rc=$?
    cat "$MIG" "$ANS" | apply >/dev/null 2>&1 || { echo "PLANT $1: COULD NOT RESTORE"; exit 1; }
    verdict "$1" $rc "$out"
  }
  answerplant() { # name old new : the same for the file that holds the answer function now
    wanted "$1" || return 0
    n=$((n + 1))
    if ! change "$ANS" "$PLANTED" "$2" "$3"; then echo "PLANT $1: PATTERN NOT FOUND"; bad=$((bad + 1)); return; fi
    apply < "$PLANTED" >/dev/null 2>&1 || { echo "PLANT $1: THE PLANTED FILE DID NOT APPLY"; bad=$((bad + 1)); apply < "$ANS" >/dev/null 2>&1; return; }
    out=$(run_tests); rc=$?
    apply < "$ANS" >/dev/null 2>&1 || { echo "PLANT $1: COULD NOT RESTORE"; exit 1; }
    verdict "$1" $rc "$out"
  }
  sqlplant() { # name sql-that-weakens [sql-that-undoes-before-the-file-is-applied-again]
    wanted "$1" || return 0
    n=$((n + 1))
    echo "$2" | apply >/dev/null || { echo "PLANT $1: SQL FAILED"; bad=$((bad + 1)); return; }
    out=$(run_tests); rc=$?
    { echo "${3:-select 1};"; cat "$MIG" "$ANS"; } | apply >/dev/null 2>&1 || { echo "PLANT $1: COULD NOT RESTORE"; exit 1; }
    verdict "$1" $rc "$out"
  }
  sqlplant sql_owner_may_write "grant update on public.book_tests to authenticated; create policy zz_write on public.book_tests for update to authenticated using (user_id = auth.uid())" "drop policy zz_write on public.book_tests"
  sqlplant sql_everyone_reads "alter policy book_tests_own_row on public.book_tests using (true)"
  sqlplant sql_connector_reads "drop policy book_tests_no_connector on public.book_tests"
  sqlplant sql_signed_out_starts "grant execute on function public.start_book_test(uuid) to anon"
  sqlplant sql_signed_out_answers "grant execute on function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb, public.confidence_level) to anon"
  sqlplant sql_two_open_tests "drop index public.book_tests_one_open_idx"
  fileplant start_connector_allowed "    raise exception 'start_book_test: not for connector sessions' using errcode = '42501';" "    null;"
  answerplant answer_connector_allowed "    raise exception 'answer_book_test: not for connector sessions' using errcode = '42501';" "    null;"
  fileplant start_no_wait_for_each_other "  perform pg_advisory_xact_lock(" "  perform pg_backend_pid(); -- ("
  fileplant start_other_persons_book "if not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then
    raise exception 'start_book_test: book not available';" "if false then
    raise exception 'start_book_test: book not available';"
  fileplant start_no_wait_after_fail "    raise exception 'start_book_test: wait';" "    null;"
  fileplant start_wait_too_short "finished_at > now() - interval '24 hours') then" "finished_at > now() - interval '23 hours') then"
  fileplant start_mastered_again "    raise exception 'start_book_test: already mastered';" "    null;"
  fileplant start_too_early "  if ideas < 3 or learned_ideas < greatest(3, ceil(ideas * 0.8)) then" "  if learned_ideas < 1 then"
  fileplant start_too_many "order by random() limit 12" "order by random() limit 20"
  fileplant start_unlearned_asked "from public.book_test_ideas(p_book_id) i where i.learned order by" "from public.book_test_ideas(p_book_id) i order by"
  fileplant start_paused_card_asked "and c.user_id = caller and c.suspended_at is null
      join" "and c.user_id = caller
      join"
  fileplant start_closed_scenario_asked "                 and coalesce(bs.last_rating, 0) < 3))" "                 and false))"
  fileplant hard_counts_as_learned "c.suspended_at is null and s.last_rating >= 3)" "c.suspended_at is null and s.last_rating >= 2)"
  fileplant paused_card_makes_learned "c.user_id = l.user_id and c.suspended_at is null and s.last_rating >= 3)" "c.user_id = l.user_id and s.last_rating >= 3)"
  fileplant archived_is_an_idea "and l.status = 'active' and b.status" "and b.status"
  fileplant overview_for_anyone "if caller is null or not exists (select 1 from public.books where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then" "if caller is null then"
  answerplant answer_counted_again "  if question.rating is not null then
    return jsonb_build_object('status', 'already', 'finished', test.finished_at is not null);
  end if;" ""
  answerplant answer_not_one_at_a_time "  select * into test from public.book_tests where id = p_test_id and user_id = caller for update;" "  select * into test from public.book_tests where id = p_test_id and user_id = caller;"
  answerplant answer_without_a_review "  perform public.submit_review(p_card_id, null, p_rating, p_elapsed_ms, p_answered_text, null, null, p_next_state, p_confidence);" ""
  answerplant answer_binned_book "  if not exists (select 1 from public.books where id = test.book_id and user_id = caller and status = 'ready' and deleted_at is null) then" "  if false then"
  answerplant pass_too_easy "passed = good >= ceil(total * 0.8)" "passed = good >= ceil(total * 0.5)"
  answerplant pass_too_hard "passed = good >= ceil(total * 0.8)" "passed = good = total"
  answerplant hard_counts_to_pass "count(*) filter (where rating >= 3) into total, good" "count(*) filter (where rating >= 2) into total, good"
  # each "must be the person's own" rule, loosened on its own, against the server key
  fk() { # name table constraint weak real
    sqlplant "$1" "alter table public.$2 drop constraint $3; alter table public.$2 add constraint $3 $4 not valid" "delete from public.book_tests; alter table public.$2 drop constraint $3; alter table public.$2 add constraint $3 $5"
  }
  fk sql_test_on_any_book book_tests book_tests_book_fkey "foreign key (book_id) references public.books (id) on delete cascade" "foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade"
  fk sql_question_on_any_test book_test_questions book_test_questions_test_fkey "foreign key (test_id) references public.book_tests (id) on delete cascade" "foreign key (user_id, test_id) references public.book_tests (user_id, id) on delete cascade"
  fk sql_question_on_any_card book_test_questions book_test_questions_card_fkey "foreign key (card_id) references public.cards (id) on delete cascade" "foreign key (user_id, card_id) references public.cards (user_id, id) on delete cascade"
  fk sql_question_on_any_lesson book_test_questions book_test_questions_lesson_fkey "foreign key (lesson_id) references public.lessons (id) on delete cascade" "foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade"
  fileplant start_ignores_answer_in_flight "finished_at is null for update;" "finished_at is null;"
  echo "stack plants: $n planted, $bad not caught"
  [ $bad -eq 0 ]; exit $?
fi
# ---- reading ----
plant missed_of_everyone "$STORE" '.eq("test_id", testId).eq("user_id", userId).lt(' '.eq("test_id", testId).lt('
plant missed_counts_good "$STORE" '.lt("rating", GOT_IT_RATING)' '.lt("rating", 5)'
plant locked_before_open "$STORE" '  if (o.open_test) return { kind: "open", testId: o.open_test };' ''
plant read_failure_as_nothing "$STORE" '  if (error) throw error;
  if (data === null) return { kind: "none" };' '  if (error) return { kind: "none" };
  if (data === null) return { kind: "none" };'
plant not_applied_breaks "$STORE" '  if (isNotSetUp(error)) return { kind: "not_set_up" };' ''
plant binned_book_has_a_screen "$STORE" '.eq("status", "ready").is("deleted_at", null).maybeSingle()' '.eq("status", "ready").maybeSingle()'
plant answers_sent_with_questions "$STORE" 'select("id, prompt, prompt_type")' 'select("id, prompt, answer, prompt_type")'
plant mastered_means_any_test "$STORE" '.eq("passed", true)' ''
plant page_breaks_on_failure "$FORBOOK" '    return "failed";' '    throw new Error("x");'
# ---- saving ----
plant settings_row_assumed "$ANSWER" '  if (ensured.error) throw ensured.error;' ''
plant settings_overwritten "$ANSWER" 'ignoreDuplicates: true' 'ignoreDuplicates: false'
plant default_retention "$ANSWER" 'getScheduler(desiredRetention, ' 'getScheduler(undefined as never, '
plant stale_not_retried "$ANSWER" '    if (attempt === 0 && /reps must increase by exactly 1/.test(error.message)) continue;' ''
plant any_failure_retried "$ANSWER" '    if (attempt === 0 && /reps must increase by exactly 1/.test(error.message)) continue;' '    if (attempt === 0) continue;'
plant refresh_after_every_answer "$ACT" '    if (saved.finished) refresh();' '    refresh();'
plant rating_unchecked "$ACT" '!grade.success || ' 'false || '
plant failure_said_saved "$ACT" '    return { status: "failed" };
  }
}' '    return { status: "saved", finished: false };
  }
}'
plant start_failure_said_started "$ACT" '    return { status: "failed" };
  }
  refresh();' '    return { status: "started" };
  }
  refresh();'
# ---- screens ----
plant waiting_offers_start "$CARDV" '          <p className="text-xs text-muted-foreground">The wait is on purpose: right after seeing the answers, a pass would show little about what you remember.</p>' '          <StartTestButton bookId={bookId} />'
plant missed_without_link "$CARDV" 'href={`/library/${bookId}#lesson-${m.lessonId}`}' 'href={`/library/${bookId}`}'
plant failure_card_silent "$CARDV" 'The final test couldn&apos;t be loaded just now. Reload to try again.' ''
plant start_pressed_twice "$START" 'disabled={!online || busy}' 'disabled={!online}'
plant start_offline_on "$START" 'disabled={!online || busy}' 'disabled={busy}'
plant answer_fetched_unasked "$RUNNER" '    shownAt.current = Date.now();' '    shownAt.current = Date.now();
    if (question) void revealCardAnswer(question.cardId);'
plant rated_twice_while_saving "$RUNNER" 'variant="outline" className="min-h-11" disabled={!online || busy !== null}' 'variant="outline" className="min-h-11" disabled={!online}'
plant moves_on_when_not_saved "$RUNNER" '    if (out.value.status !== "saved") {' '    if (false) {'
plant no_reread_at_the_end "$RUNNER" 'return router.refresh();' 'return;'
plant focus_stays_behind "$RUNNER" '    if (index > 0) heading.current?.focus();' ''
plant answer_editable_after_seeing "$RUNNER" 'readOnly={answer !== null}' 'readOnly={false}'
plant typed_answer_dropped "$RUNNER" 'answerBookTest(testId, question.cardId, rating, text, took.current, sure)' 'answerBookTest(testId, question.cardId, rating, "", took.current, sure)'
plant offline_rating_on "$RUNNER" '<Button type="button" className="min-h-11" disabled={!online || busy !== null || sure === null}' '<Button type="button" className="min-h-11" disabled={busy !== null || sure === null}'
plant retry_time_not_said "$VIEW" '{retryAt ? ' '{false ? '
plant library_mark_gone "$LIB" '{marks.mastered.has(book.id) ? (' '{false ? ('
plant missed_lessons_failure_hidden "$STORE" '  if (lessons.error) throw lessons.error;' ''
plant question_read_failure_hidden "$STORE" '  if (asked.error) throw asked.error;' ''
plant card_read_failure_hidden "$STORE" '  if (cards.error) throw cards.error;' ''
plant only_first_200_marked "$STORE" 'from < bookIds.length; from += 200' 'from < Math.min(bookIds.length, 200); from += 200'
plant fitted_weights_dropped "$ANSWER" 'await getUserFsrsWeights(client, userId)' 'undefined'
plant library_date_in_utc "$LIB" 'formatDay(marks.mastered.get(book.id)!, marks.timeZone)' 'formatDay(marks.mastered.get(book.id)!, "UTC")'
plant marks_failure_silent "$LIB" '{marks.failed ? (' '{false ? ('
plant marks_failure_not_flagged "$FORBOOK" 'return { mastered: new Map(), timeZone: "UTC", failed: true };' 'return { mastered: new Map(), timeZone: "UTC" };'
plant retry_promised_bare "$CARDV" '  return toGo ? (' '  return false ? ('
plant waiting_to_go_lost "$STORE" 'return { kind: "waiting", retryAt: o.retry_at, missed, ...stillToLearn(o) };' 'return { kind: "waiting", retryAt: o.retry_at, missed };'
plant result_to_go_lost "$STORE" '      ...missing,' ''
plant result_to_go_not_shown "$VIEW" 'toGo={test.toGo}' ''
plant overview_failure_hidden "$STORE" '      if (overview.error) throw overview.error;' ''
echo "unit plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
