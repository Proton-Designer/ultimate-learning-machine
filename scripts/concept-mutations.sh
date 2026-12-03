#!/bin/bash
# Planted mistakes for the concept map (card F3): break ONE rule in the code (the file is restored from a saved copy after each run) and confirm a test FAILS.
# "unit" plants run the unit tests (no Docker); "stack" plants run the two-person database test and need the stack, so they run only inside
# scripts/test-promotions.sh with ULM_PR_CONCEPT_MUTATIONS=1. The clean run must pass first.
#   agent-job test -- scripts/concept-mutations.sh                              unit plants
#   ULM_PR_CONCEPT_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh     stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/concepts components/self-mastery "app/(app)/library" lib/self-mastery/ingestion/__tests__/merging-idea-vectors.test.ts)
STACK=(integration-promotions/concepts.itest.ts)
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

SIM=lib/self-mastery/concepts/similarity.ts
BUILD=lib/self-mastery/concepts/build-concepts.ts
FETCH=lib/self-mastery/concepts/fetch-concepts.ts
VEC=lib/self-mastery/concepts/idea-vector.ts
VIEW=components/self-mastery/concept-map.tsx
STAGES=lib/self-mastery/ingestion/worker-stages.ts
PAGE="app/(app)/library/concepts/page.tsx"

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -20; exit 1; }
echo "clean run ($MODE): passes"

if [ "$MODE" = stack ]; then
  # NOT planted (equivalent on a real database): the user_id filters and the books "deleted_at" filter, each a second layer behind a row rule (the unit plants cover their text)
  plant st_archived_lesson_shown "$FETCH" '      .eq("status", "active")
' ''
  plant st_unselected_lesson_shown "$FETCH" '      .not("rank", "is", null)
' ''
  plant st_processing_book_shown "$FETCH" '.eq("user_id", userId).eq("status", "ready")' '.eq("user_id", userId)'
  plant st_vectors_not_read "$FETCH" '${titles.size > 1 ? ", embedding, embedding_model" : ""}' ''
  plant st_models_mixed "$SIM" ' && x.vectorModel === y.vectorModel' ''
  plant st_vectors_not_stored "$STAGES" '.update({ rank: i, ...ideaVectors.get(survivors[i]!.coreClaim) })' '.update({ rank: i })'
  echo "stack plants: $n planted, $bad not caught"
  [ $bad -eq 0 ]; exit $?
fi
# ---- unit: matching ------------------------------------------------------------------------------------------------------------------
plant word_limit_lower "$SIM" 'export const WORD_LIMIT = 0.4;' 'export const WORD_LIMIT = 0.3;'
plant word_limit_higher "$SIM" 'export const WORD_LIMIT = 0.4;' 'export const WORD_LIMIT = 0.5;'
plant negation_veto_gone "$SIM" '  if (a.negated !== b.negated) return true;
' ''
plant number_veto_gone "$SIM" '  if (a.numbers !== "" && b.numbers !== "" && a.numbers !== b.numbers) return true;
' ''
plant opposite_veto_gone "$SIM" '  return opposed(a, b);' '  return false;'
plant dont_not_opened "$SIM" '    .replace(/n['"'"'’]t\b/g, " not")
' ''
plant vector_floor_gone "$SIM" ' && shared >= VECTOR_WORD_FLOOR' ''
plant vector_limit_low "$SIM" 'export const VECTOR_LIMIT = 0.9;' 'export const VECTOR_LIMIT = 0.5;'
plant models_mixed "$SIM" ' && x.vectorModel === y.vectorModel' ''
# ---- unit: grouping and ranking ------------------------------------------------------------------------------------------------------
plant same_book_merged "$BUILD" '      if (g.books.has(m.lesson.bookId)) continue;
' ''
plant chain_merge "$BUILD" '          all = false;
          break;' '          continue;'
plant first_match_not_closest "$BUILD" '      if (!best || score > best.score)' '      if (!best)'
plant core_ignores_books "$BUILD" 'const core = bookCount > 1 || nearTop;' 'const core = nearTop;'
plant core_share_wide "$BUILD" 'export const CORE_SHARE = 0.2;' 'export const CORE_SHARE = 0.5;'
plant order_ignores_books "$BUILD" 'b.bookCount - a.bookCount || ' ''
plant order_ignores_place "$BUILD" ' || a.bestPlace - b.bestPlace' ''
plant position_from_stored_rank "$BUILD" 'position: i + 1, of: list.length' 'position: lesson.rank + 1, of: list.length'
plant joined_by_always_words "$BUILD" 'joinedBy: bookCount > 1 ? (g.meaning ? "meaning" : "words") : null,' 'joinedBy: bookCount > 1 ? "words" : null,'
plant wordless_lessons_never_compared "$BUILD" '  if (content.size === 0) return wordless.get(m.prepared.exact) ?? [];' '  if (content.size === 0) return [];'
plant candidates_need_too_many_words "$BUILD" 'Math.ceil(VECTOR_WORD_FLOOR * content.size)' 'Math.ceil(0.5 * content.size)'
# ---- unit: reading -------------------------------------------------------------------------------------------------------------------
plant books_user_filter_removed "$FETCH" '.eq("user_id", userId).eq("status", "ready")' '.eq("status", "ready")'
plant books_ready_filter_removed "$FETCH" '.eq("user_id", userId).eq("status", "ready")' '.eq("user_id", userId)'
plant books_hidden_filter_removed "$FETCH" '.eq("status", "ready").is("deleted_at", null)' '.eq("status", "ready")'
plant lessons_user_filter_removed "$FETCH" '      .eq("user_id", userId)
' ''
plant lessons_active_filter_removed "$FETCH" '      .eq("status", "active")
' ''
plant lessons_rank_filter_removed "$FETCH" '      .not("rank", "is", null)
' ''
plant only_first_page "$FETCH" '    if (got.length < PAGE_SIZE) break;' '    break;'
plant cut_not_said "$FETCH" '      truncated = true;
' ''
plant vectors_asked_for_one_book "$FETCH" 'titles.size > 1 ?' 'titles.size > 0 ?'
plant mechanism_fallback_gone "$FETCH" ' || (r.mechanism ?? "").trim()' ''
plant bad_vector_accepted "$FETCH" ' && value.every((n) => typeof n === "number" && Number.isFinite(n))' ''
plant wrong_size_stored "$VEC" 'vector.length === IDEA_VECTOR_SIZE' 'vector.length > 0'
plant vectors_not_stored "$STAGES" '.update({ rank: i, ...ideaVectors.get(survivors[i]!.coreClaim) })' '.update({ rank: i })'
# ---- unit: the screen ----------------------------------------------------------------------------------------------------------------
plant link_without_anchor "$VIEW" '`/library/${s.bookId}#lesson-${s.lessonId}`' '`/library/${s.bookId}`'
plant other_wording_hidden "$VIEW" '{source.claim && source.title !== name ? ' '{false ? '
plant one_book_note_gone "$VIEW" '  if (map.bookCount < 2) return' '  if (map.bookCount < 1) return'
plant words_only_note_gone "$VIEW" '  if (map.withVector === 0) return' '  if (map.withVector < 0) return'
plant empty_state_gone "$VIEW" '      {map.lessonCount === 0 ? (
        <div' '      {false ? (
        <div'
plant truncation_not_said "$VIEW" '      {map.truncated ? (' '      {false ? ('
plant page_without_session_check "$PAGE" '  const user = await requirePageUser();' '  const user = { id: "" };'
echo "unit plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
