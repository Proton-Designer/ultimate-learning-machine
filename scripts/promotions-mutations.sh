#!/bin/bash
# Planted mistakes for "try a lesson": break ONE rule in the code (the file is restored from a saved copy after each run) and confirm a
# test FAILS. "unit" plants run the unit tests (no Docker); "stack" plants run the two-person database test and need the stack, so they
# run only inside scripts/test-promotions.sh with ULM_PR_MUTATIONS=1 (ULM_PR_DB_CONTAINER set). The clean runs must pass first.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/promotions "app/(app)/personal/__tests__/promotion-actions.test.ts" components/promotions components/self-mastery/__tests__/self-mastery-library.test.tsx components/self-mastery/__tests__/lesson-card-try-this.test.tsx "app/(app)/__tests__/signed-out.test.ts")
bad=0; n=0; skipped=0
ORIG=$(mktemp)

plant() { # mode name file old new
  local mode="$1" name="$2" file="$3" old="$4" new="$5"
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
  if [ "$mode" = stack ]; then out=$(npx vitest run --config vitest.promotions.config.ts 2>&1); rc=$?; else out=$(npx vitest run "${UNIT[@]}" 2>&1); rc=$?; fi
  cp "$ORIG" "$file"
  if [ $rc -eq 0 ]; then echo "PLANT $name ($mode): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name ($mode): caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-150)"; fi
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
plant unit any_verdict_text_accepted "$PA" "if (!promotionId || !isVerdict(raw.verdict))" "if (!promotionId)"
plant unit text_not_capped "$PA" "textInput(raw.acceptedText, ACCEPTED_TEXT_MAX_CHARS)" 'String(raw.acceptedText ?? "")'
plant unit failed_save_clears_the_text "$SH" "        setError(result.message);
        return;" '        setError(result.message);
        setAcceptedText("");
        return;'
plant unit abandoned_saved_without_asking "$VC" 'if (verdict === "abandoned" && !showReason) {' "if (false) {"
plant unit failed_verdict_not_shown "$VC" "      if (!result.ok) setError(result.message);
    } finally" "      void result;
    } finally"
plant unit try_this_not_on_the_lesson "components/self-mastery/lesson-card.tsx" "      <PromoteLessonSheet lessonId={lesson.id} lessonTitle={lesson.title} actionTemplate={lesson.actionTemplate} existingPromotion={promotion} />" ""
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
plant unit sheet_keeps_the_old_lessons_form "$SH" '    setAcceptedText(actionTemplate ?? "");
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

# (Two more stack plants were tried and are NOT kept, because on the real database they change nothing: the book rule already hides a hidden
# book from its owner, so "hidden books ask for a check-in" cannot show there, and the database's own trigger refuses a second answer with
# the same sentence, so "the read of the ended promotion removed" cannot show there. Both are caught by the unit plants above.)
rm -f "$ORIG"
echo "PLANTED MISTAKES: $n tried, $bad not caught ($skipped stack plants skipped: they run inside scripts/test-promotions.sh with ULM_PR_MUTATIONS=1)"
[ $bad -eq 0 ]
