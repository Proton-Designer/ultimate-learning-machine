#!/bin/bash
# Planted mistakes for "try a lesson": break ONE rule in the code (the file is restored from a saved copy after each run) and confirm a
# test FAILS. "unit" plants run the unit tests (no Docker); "stack" plants run the two-person database test and need the stack, so they
# run only inside scripts/test-promotions.sh with ULM_PR_MUTATIONS=1 (ULM_PR_DB_CONTAINER set). The clean runs must pass first.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/promotions "app/(app)/personal/__tests__/promotion-actions.test.ts" components/promotions components/self-mastery/__tests__/self-mastery-library.test.tsx components/self-mastery/__tests__/lesson-card-try-this.test.tsx components/self-mastery/__tests__/book-detail-read.test.tsx "app/(app)/__tests__/signed-out.test.ts" "app/(app)/__tests__/pages.test.tsx" components/__tests__/watched-saves.test.tsx lib/notifications/__tests__/due-card-notification.test.ts)
bad=0; n=0; skipped=0
ORIG=$(mktemp)

plant() { # mode name file old new
  local mode="$1" name="$2" file="$3" old="$4" new="$5"
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  if [ "$mode" = stack ] && [ -z "${ULM_PR_DB_CONTAINER:-}" ]; then skipped=$((skipped + 1)); return; fi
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
  if [ "$mode" = stack ]; then out=$(npx vitest run --config vitest.promotions.config.ts --reporter=verbose 2>&1); rc=$?; else out=$(npx vitest run "${UNIT[@]}" --reporter=verbose 2>&1); rc=$?; fi
  cp "$ORIG" "$file"
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-150)
  # a run that fails without a failing test (a file that no longer loads, say) proves nothing
  if [ $rc -eq 0 ]; then echo "PLANT $name ($mode): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $name ($mode): RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$out" | tail -8; bad=$((bad + 1))
  else echo "PLANT $name ($mode): caught -> $first"; fi
}

CI=lib/promotions/check-in.ts
AC=lib/promotions/actions-core.ts
RC=lib/promotions/read-core.ts
PA="app/(app)/personal/promotion-actions.ts"
SH=components/promotions/promote-lesson-sheet.tsx
VC=components/promotions/verdict-card.tsx

# the clean runs first: a "caught" means nothing if the tests did not pass before
out=$(npx vitest run "${UNIT[@]}" 2>&1) || { echo "THE CLEAN UNIT RUN FAILED"; echo "$out" | tail -20; exit 1; }
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then out=$(npx vitest run --config vitest.promotions.config.ts 2>&1) || { echo "THE CLEAN STACK RUN FAILED"; echo "$out" | tail -20; exit 1; }; fi
echo "clean runs: pass"

plant unit check_in_30_days "$CI" "CHECK_IN_DAYS = 3;" "CHECK_IN_DAYS = 30;"
plant unit check_in_in_utc "$CI" "localDateString(now, timezone), CHECK_IN_DAYS" 'localDateString(now, "UTC"), CHECK_IN_DAYS'
plant unit check_in_time_not_set "$AC" "      verdict_due_at: checkInDueAt(now, timezone).toISOString(),
" ""
plant unit hidden_book_allowed "$AC" "if (deletedAt) throw" "if (false) throw"
plant unit lesson_not_the_callers "$AC" '    .eq("id", input.lessonId)
    .eq("user_id", userId)' '    .eq("id", input.lessonId)'
plant unit verdict_promotion_not_the_callers "$AC" '    .eq("id", input.promotionId)
    .eq("user_id", userId)' '    .eq("id", input.promotionId)'
plant unit abandoned_without_reason "$AC" 'if (input.verdict === "abandoned" && !reason) throw new PromotionMessage(NO_REASON_MESSAGE);' ""
plant unit answered_twice_allowed "$AC" "if (promotion.retired_at) throw new PromotionMessage(ALREADY_ANSWERED);" ""
plant unit database_text_shown "$AC" "      default:
        throw new PromotionMessage(GENERIC);" "      default:
        throw new PromotionMessage((error as { message: string }).message);"
plant unit hidden_books_ask_for_check_in "$RC" '.is("deleted_at", null)' ""
plant unit still_testing_asked_again_at_once "$RC" "if (last && !dueAgain(" "if (false && !dueAgain("
plant unit due_list_not_the_callers "$RC" '    .eq("user_id", userId)
    .is("retired_at", null)
    .lte(' '    .is("retired_at", null)
    .lte('
plant unit session_checked_after_values "$PA" 'export async function promoteLesson(input: unknown): Promise<ActionResult<{ promotionId: string }>> {
  const { supabase, userId } = await requireUser();
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const lessonId = idInput(raw.lessonId);
  if (!lessonId) return { ok: false, message: BAD_INPUT };' 'export async function promoteLesson(input: unknown): Promise<ActionResult<{ promotionId: string }>> {
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const lessonId = idInput(raw.lessonId);
  if (!lessonId) return { ok: false, message: BAD_INPUT };
  const { supabase, userId } = await requireUser();'
plant unit any_verdict_text_accepted "$PA" "!isVerdict(raw.verdict) || " ""
plant unit text_not_capped "$PA" "if (cueOver(cue) > 0 || actionOver(action) > 0)" "if (false)"
plant unit failed_save_clears_the_text "$SH" "        setError(result.message);
        return;" '        setError(result.message);
        setParts({ cue: "", action: "" });
        return;'
plant unit abandoned_saved_without_asking "$VC" 'if (verdict === "abandoned" && !reason.trim()) {' "if (false) {"
plant unit failed_verdict_not_shown "$VC" "      if (!result.ok) setError(result.message);
    } finally" "      void result;
    } finally"
plant unit try_this_not_on_the_lesson "components/self-mastery/lesson-card.tsx" '      {promotion === "unknown" ? null : <PromoteLessonSheet lessonId={lesson.id} lessonTitle={lesson.title} actionTemplate={lesson.actionTemplate} existingPromotion={promotion} />}' ""
plant unit check_ins_not_on_the_library_page "components/self-mastery/self-mastery-library.tsx" "      <CheckInList promotions={checkIns} />" ""
plant unit active_read_puts_every_lesson_in_the_address "$RC" '    .is("retired_at", null)
    .limit(ACTIVE_PROMOTIONS_LIMIT);' '    .is("retired_at", null)
    .in("lesson_id", lessonIds)
    .limit(ACTIVE_PROMOTIONS_LIMIT);'
plant unit active_read_not_picked_by_lesson "$RC" "    if (!wanted.has(p.lesson_id)) continue;
" ""
plant unit every_error_text_shown "$PA" "e instanceof PromotionMessage ? e.message : GENERIC_MESSAGE" "e instanceof Error ? e.message : GENERIC_MESSAGE"
plant unit profile_read_outside_the_safety_net "$PA" "  try {
    const profile = await getProfile();
    result = await promoteLessonCore(" "  const profile = await getProfile();
  try {
    result = await promoteLessonCore("
plant unit sheet_shows_the_reply_for_another_lesson "$SH" "      if (shownLesson.current !== forLesson) return;
      if (!result.ok) {" "      if (!result.ok) {"
plant unit sheet_late_success_does_not_refresh "$SH" "      if (result.ok) router.refresh(); // the data changed, whichever lesson is on screen now
" ""
plant unit sheet_keeps_the_old_lessons_form "$SH" '    setParts(fromBookAction(actionTemplate ?? ""));
    setError(null);
    setOpen(false);
  }' '  }'
plant unit sheet_forgets_which_lesson_is_shown "$SH" "    shownLesson.current = lessonId;
" ""
plant unit card_shows_the_reply_for_another_promotion "$VC" "      if (shownPromotion.current !== forPromotion) return;
      if (!result.ok) setError(result.message);" "      if (!result.ok) setError(result.message);"
plant stack stack_check_in_time_not_set "$AC" "      verdict_due_at: checkInDueAt(now, timezone).toISOString(),
" ""
plant unit hidden_book_join_removed "$AC" '.select("id, books!inner(deleted_at)")' '.select("id")'
plant stack stack_hidden_book_join_removed "$AC" '.select("id, books!inner(deleted_at)")' '.select("id")'

# ---- the plan in two parts (card F9) ----
PL=lib/promotions/plan.ts
LC=components/self-mastery/lesson-card.tsx
BD=components/self-mastery/book-detail-view.tsx
LIB=components/self-mastery/self-mastery-library.tsx
RV="app/(app)/review/page.tsx"
NT=lib/notifications/due-card-notification.ts
plant unit if_said_twice "$PL" '.replace(/^(if|when)\b\s*/i, "")' ''
plant unit ill_said_twice "$PL" '.replace(/^(then\b[\s,]*)?(i['"'"'’]ll|i will)\b\s*/i, "")' ''
plant unit one_part_enough "$PL" 'if (!when || !what) return "";' 'if (!when && !what) return "";'
plant unit book_when_not_split "$PL" 'const cue = found ? cuePart(found[1]!) : "";' 'const cue = "";'
plant unit book_capital_kept "$PL" 'return { cue, action: lowerStart(action) };' 'return { cue, action };'
plant unit parts_not_required "$PA" '  if (!acceptedText) return { ok: false, message: BOTH_PARTS_MESSAGE };
' ''
plant unit review_not_redrawn "$PA" '  revalidatePath("/review");
' ''
plant unit too_long_offered_on_screen "$SH" 'const plan = fits ? planSentence(parts.cue, parts.action) : "";' 'const plan = planSentence(parts.cue, parts.action);'
# the server measures what the screen measures, and never shortens (the lead's finding on the first version)
plant unit server_cuts_raw_text "$PA" '  const cue = typeof raw.cue === "string" ? raw.cue : "";
  const action = typeof raw.action === "string" ? raw.action : "";' '  const cue = textInput(raw.cue, 300);
  const action = textInput(raw.action, 700);'
plant unit measured_before_words_taken_off "$PL" 'return Math.max(0, part(text).length - max);' 'return Math.max(0, text.length - max);'
plant unit one_too_many_let_in "$PL" 'return Math.max(0, part(text).length - max);' 'return Math.max(0, part(text).length - max - 1);'
plant unit raw_text_not_bounded "$PL" '  if (text.length > RAW_PART_MAX_CHARS) return text.length - max;
' ''
plant unit when_measured_with_action_limit "$PL" 'export const cueOver = (text: string) => over(text, cuePart, CUE_MAX_CHARS);' 'export const cueOver = (text: string) => over(text, cuePart, ACTION_MAX_CHARS);'
# ---- one answer saved once, with what happened ----
plant unit answer_id_drawn "$AC" 'const id = answerId(userId, input.promotionId, input.answered);' 'const id = crypto.randomUUID();'
plant unit answer_id_same_every_time "$AC" '`ulm-verdict:${userId}:${promotionId}:${answered}`' '`ulm-verdict:${userId}:${promotionId}`'
plant unit retry_called_failure "$AC" '  if (earlier && same(earlier)) return { verdictId: id };
' ''
plant unit other_answer_called_saved "$AC" 'if (earlier && same(earlier)) return' 'if (earlier) return'
plant unit answers_not_counted "$AC" 'if (earlier || (saved ?? []).length !== input.answered) throw' 'if (earlier) throw'
plant unit clash_called_saved "$AC" 'if (first && same(first)) return { verdictId: id };' 'return { verdictId: id };'
plant unit saved_read_failure_ignored "$AC" '  if (savedError) throw new PromotionMessage(GENERIC);
' ''
plant unit what_happened_only_when_abandoned "$AC" 'reason: reason || null })' 'reason: input.verdict === "abandoned" ? reason : null })'
plant unit any_count_accepted "$PA" ' || answered === null) return' ') return'
plant unit what_happened_not_sent "$VC" 'reason, answered: promotion.answered }' 'reason: "", answered: promotion.answered }'
plant unit count_not_sent "$VC" 'answered: promotion.answered' 'answered: 0'
plant unit spaces_count_as_reason "$VC" 'if (verdict === "abandoned" && !reason.trim()) {' 'if (verdict === "abandoned" && !reason) {'
plant unit cursor_not_moved "$VC" '      field.current?.focus();
' ''
# ---- reading it back ----
plant unit oldest_answer_decides "$RC" 'const last = mine.at(-1);' 'const last = mine[0];'
plant unit answers_first_page_only "$RC" '      if ((data ?? []).length < PAGE) break;
    }
  }
  return out;' '      break;
    }
  }
  return out;'
plant unit tries_first_page_only "$RC" '    if ((data ?? []).length < PAGE) break;
  }
  if (mine.length === 0)' '    break;
  }
  if (mine.length === 0)'
plant unit tries_of_anyone "$RC" '      .select("id, lesson_id, accepted_text, started_at")
      .eq("user_id", userId)' '      .select("id, lesson_id, accepted_text, started_at")'
plant unit answers_of_anyone "$RC" '        .select("promotion_id, verdict, verdict_at, reason")
        .eq("user_id", userId)' '        .select("promotion_id, verdict, verdict_at, reason")'
plant unit answers_failure_hidden "$RC" '      if (error) throw error;
      out.push' '      out.push'
plant unit tries_failure_hidden "$RC" '    if (error) throw error;
    mine.push' '    mine.push'
plant unit unanswered_try_listed "$RC" '    if (own.length === 0) continue;
' ''
plant unit history_not_on_lesson "$LC" '      <LessonTries tries={tries} />
' ''
plant unit unknown_offered "$LC" '{promotion === "unknown" ? null : <PromoteLessonSheet lessonId={lesson.id} lessonTitle={lesson.title} actionTemplate={lesson.actionTemplate} existingPromotion={promotion} />}' '<PromoteLessonSheet lessonId={lesson.id} lessonTitle={lesson.title} actionTemplate={lesson.actionTemplate} existingPromotion={promotion} />'
plant unit trying_read_failure_hidden "$BD" 'getActivePromotionsForLessons(lessonIds).catch(() => null)' 'getActivePromotionsForLessons(lessonIds).catch(() => ({}) as never)'
plant unit history_read_failure_hidden "$BD" 'getTriesForLessons(lessonIds).catch(() => null)' 'getTriesForLessons(lessonIds).catch(() => ({}) as never)'
plant unit library_check_in_failure_hidden "$LIB" 'getDueCheckIns().catch(() => null)' 'getDueCheckIns().catch(() => [])'
plant unit review_without_check_ins "$RV" '      <CheckInList promotions={checkIns} />
' ''
plant unit review_check_in_failure_hidden "$RV" 'getDueCheckIns().catch(() => null)' 'getDueCheckIns().catch(() => [])'
# ---- the daily reminder ----
plant unit check_ins_alone_are_quiet "$NT" 'if (due === 0 && checkIns === 0) return "quiet";' 'if (due === 0) return "quiet";'
plant unit check_ins_left_out_of_message "$NT" 'body: `${cardWords} ${checkWords}`' 'body: cardWords'
plant unit check_in_failure_stops_reminder "$NT" '    return 0;
  }
}' '    throw err;
  }
}'
plant stack stack_answer_id_drawn "$AC" 'const id = answerId(userId, input.promotionId, input.answered);' 'const id = crypto.randomUUID();'
plant stack stack_retry_called_failure "$AC" 'if (first && same(first)) return { verdictId: id };' ''
plant stack stack_what_happened_dropped "$AC" 'reason: reason || null })' 'reason: input.verdict === "abandoned" ? reason : null })'
plant stack stack_check_ins_not_counted "$NT" 'if (due === 0 && checkIns === 0) return "quiet";' 'if (due === 0) return "quiet";'

# (Two more stack plants were tried and are NOT kept, because on the real database they change nothing: the book rule already hides a hidden
# book from its owner, so "hidden books ask for a check-in" cannot show there, and the database's own trigger refuses a second answer with
# the same sentence, so "the read of the ended promotion removed" cannot show there. Both are caught by the unit plants above.)
rm -f "$ORIG"
echo "PLANTED MISTAKES: $n tried, $bad not caught ($skipped stack plants skipped: they run inside scripts/test-promotions.sh with ULM_PR_MUTATIONS=1)"
[ $bad -eq 0 ]
