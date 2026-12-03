#!/bin/bash
# Planted mistakes for the skill tree (card F6): break ONE rule (the file is restored from a saved copy after each run) and confirm a test FAILS.
# "unit" plants run the unit tests (no Docker); "stack" plants run the two-person database test and need the stack, so they run only inside
# scripts/test-promotions.sh with ULM_PR_SKILL_MUTATIONS=1. The clean run must pass first. There is no database file in this card.
#   agent-job test -- scripts/skill-mutations.sh                              unit plants
#   ULM_PR_SKILL_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh     stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/skill components/self-mastery/__tests__/skill-tree.test.tsx components/self-mastery/__tests__/concept-map.test.tsx "app/(app)/library/__tests__/concepts-page.test.tsx")
STACK=(integration-promotions/skill.itest.ts)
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

S=lib/self-mastery/skill/steps.ts
L=lib/self-mastery/skill/load.ts
C=lib/self-mastery/skill/concept-steps.ts
T=components/self-mastery/skill-tree.tsx
M=components/self-mastery/concept-map.tsx
P="app/(app)/library/concepts/page.tsx"

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -20; exit 1; }
echo "clean run ($MODE): passes"

if [ "$MODE" = stack ]; then
  # NOT planted (equivalent on a real database): the user_id filters (a second layer behind the row rules; the unit plants cover their text)
  plant st_still_testing_counts "$L" '.eq("lesson_verdicts.verdict", "adopted")' ''
  plant st_verdict_not_required "$L" 'lesson_verdicts!inner(verdict)' 'lesson_verdicts(verdict)'
  plant st_no_action_ignored "$L" 'const noAction = new Set(withoutAction.map((r) => r.id));' 'const noAction = new Set<string>();'
  plant st_reviews_not_read "$L" 'const toCheck = mine.filter(' 'const toCheck = mine.filter(() => false).filter('
  plant st_new_states_only "$L" '.neq("state", "new")' '.eq("state", "new")'
  plant st_failure_swallowed "$L" '    if (error) throw error;' '    if (error) return rows;'
  echo "stack plants: $n planted, $bad not caught"
  [ $bad -eq 0 ]; exit $?
fi
# ---- the steps ----
plant seen_without_answer "$S" '  if (!cards.some((c) => c.state !== null && c.state.state !== "new")) return' '  if (cards.length === 0) return'
plant hard_counts_as_good "$S" '(c.state.lastRating ?? 0) >= PASSED_RATING;' '(c.state.lastRating ?? 0) >= 2;'
plant one_why_enough "$S" '!asked.every(passed)' '!asked.some(passed)'
plant why_ignored "$S" 'const asked = why.length > 0 ? why : recall;' 'const asked = recall.length > 0 ? recall : why;'
plant recall_same_day "$S" ' && again.at - before.at >= SPACING_MS' ''
plant recall_first_answer "$S" '  const i = newest.findIndex((r) => r.stateBefore === "review");' '  const i = 0;'
plant recall_old_pass_kept "$S" '  const newest = [...reviews].sort((a, b) => b.at - a.at);' '  const newest = [...reviews].filter((r) => r.rating >= PASSED_RATING).sort((a, b) => b.at - a.at);'
plant reviews_order_trusted "$S" '  const newest = [...reviews].sort((a, b) => b.at - a.at);' '  const newest = [...reviews];'
plant recall_card_state_ignored "$S" 'c.state?.state === "review" && (c.state.lastRating ?? 0) >= PASSED_RATING;' 'c.state !== null;'
plant never_fades "$S" 'cardRetrievability(c.state, now) >= FADED_BELOW' 'true'
plant fade_not_said "$S" 'return { ...facts, step: 2, note: "faded" };' 'return { ...facts, step: 2, note: null };'
plant miss_not_said "$S" 'recall.some((c) => c.state?.state === "relearning") ? "missed" : null' 'null'
plant applied_ignored "$S" '  if (opts.applied) return { ...facts, step: 4, note: null };' ''
plant try_offered_without_action "$S" '  if (p.step === 3) return p.canTry ? TRY :' '  if (p.step === 3) return true ? TRY :'
plant best_lesson_not_taken "$C" 'if (lesson && (!best || lesson.step > best.step))' 'if (lesson && !best)'
plant any_address_filters "$C" 'return STEPS.some((s) => s.key === value) ? (value as StepKey) : null;' 'return typeof value === "string" ? (value as StepKey) : null;'
# ---- the reading ----
plant cards_any_person "$L" 'select("id, lesson_id, prompt_type").eq("user_id", userId)' 'select("id, lesson_id, prompt_type")'
plant states_any_person "$L" '        .eq("user_id", userId)
        .neq("state", "new")' '        .neq("state", "new")'
plant reviews_any_person "$L" 'select("card_id, rating, state_before, reviewed_at").eq("user_id", userId)' 'select("card_id, rating, state_before, reviewed_at")'
plant verdicts_any_person "$L" 'select("lesson_id, lesson_verdicts!inner(verdict)").eq("user_id", userId)' 'select("lesson_id, lesson_verdicts!inner(verdict)")'
plant still_testing_counts "$L" '.eq("lesson_verdicts.verdict", "adopted")' ''
plant one_page_only "$L" '    if (got.length < PAGE_ROWS) return rows;' '    return rows;'
plant one_group_of_reviews "$L" 'i += REVIEW_CARDS_PER_READ' 'i += 1e9'
plant failure_swallowed "$L" '    if (error) throw error;' '    if (error) return rows;'
plant reads_with_nothing_asked "$L" '  if (wanted.size === 0) return out;' ''
# ---- the screen and page ----
plant failure_shown_as_nothing "$P" '    (): SkillState => ({ status: "failed" }),' '    (): SkillState => ({ status: "ok", byLesson: new Map() }),'
plant failed_words_gone "$M" '          {skill?.status === "failed" ? (' '          {false ? ('
plant filter_ignored "$M" 'const shown = byLesson && filter ?' 'const shown = false ?'
plant empty_filter_silent "$M" '          {shown.length === 0 ? (' '          {false ? ('
plant counts_gone "$T" '                {s.word} ({counts[i]})' '                {s.word}'
plant word_gone "$T" '        <StepMark step={p.step} />
        {word}' '        <StepMark step={p.step} />'
plant active_filter_not_marked "$T" 'aria-current={filter === s.key ? "true" : undefined}' 'aria-current={undefined}'
plant book_not_named "$T" '{concept.sources.length > 1 ? <p' '{false ? <p'
plant faded_not_shown "$T" '{p.lesson.note === "faded" ? <span' '{false ? <span'
plant long_title_link_cannot_wrap "$M" 'underline underline-offset-4 [overflow-wrap:anywhere]">' 'underline underline-offset-4 break-words">'
plant long_title_line_cannot_wrap "$T" 'text-muted-foreground [overflow-wrap:anywhere]">From your furthest lesson:' 'text-muted-foreground break-words">From your furthest lesson:'
plant link_to_wrong_lesson "$T" 'href={`/library/${p.source.bookId}#lesson-${p.source.lessonId}`}' 'href={`/library/${concept.sources[0]!.bookId}#lesson-${concept.sources[0]!.lessonId}`}'
echo "unit plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
