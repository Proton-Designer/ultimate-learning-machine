#!/bin/bash
# Planted mistakes for card F2 (questions that level up, writing missing scenario questions): break ONE thing in the code (restored from a saved
# copy after each run) and confirm a test FAILS. The clean run must pass first.
#   agent-job test -- scripts/scenario-mutations.sh          ONLY="a,b" runs just those
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
bad=0; n=0
ORIG=$(mktemp); CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap 'restore; rm -f "$ORIG"' EXIT
trap 'exit 130' INT TERM

run_tests() {
  npx vitest run lib/self-mastery/session lib/self-mastery/__tests__/scenarios.test.ts lib/self-mastery/__tests__/scenarios-requests.test.ts "app/(app)/library" "app/(app)/personal/__tests__/self-mastery-session-actions.test.ts" \
    components/self-mastery/__tests__/scenario-writer.test.tsx components/self-mastery/__tests__/book-detail-scenarios.test.tsx 2>&1
}

plant() { # name file old new
  local name="$1" file="$2" old="$3" new="$4"
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  n=$((n + 1))
  cp "$file" "$ORIG"; CUR="$file"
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
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '×|^ *(FAIL|AssertionError|Error)' | cut -c1-150)"; fi
}

L=lib/self-mastery/session/level-up.ts; B=lib/self-mastery/session/build-session.ts; S=lib/self-mastery/scenarios.ts
H='app/(app)/personal/self-mastery-session-actions.ts'; A='app/(app)/library/scenario-actions.ts'
W=components/self-mastery/scenario-writer.tsx; V=components/self-mastery/book-detail-view.tsx

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run: passes"

plant hard_counts_as_passed "$L" 'export const PASSED_RATING = 3;' 'export const PASSED_RATING = 2;'
plant unanswered_counts_as_passed "$L" '`last_rating.is.null,last_rating.lt.${PASSED_RATING}`' '`last_rating.lt.${PASSED_RATING}`'
plant cloze_not_a_first_step "$L" '["free_recall", "cloze", WHY_TYPE]' '["free_recall", WHY_TYPE]'
plant why_not_a_first_step "$L" '["free_recall", "cloze", WHY_TYPE]' '["free_recall", "cloze"]'
plant paused_first_step_blocks "$L" '      .is("cards.suspended_at", null)
      .order("card_id", { ascending: true })
      .range(from, to)
  );
  // a why question' '      .order("card_id", { ascending: true })
      .range(from, to)
  );
  // a why question'
plant started_scenarios_held "$L" '      .eq("state", "new")
' ''
plant other_peoples_answers_block "$L" '      .eq("user_id", userId)
      .or(' '      .or('
plant only_first_page "$L" 'if (got.length < PAGE_ROWS) return rows;' 'return rows;'
plant failed_read_is_nothing "$L" 'if (error) throw error;' 'if (error) return rows;'
plant lessons_mixed_up "$L" 'return new Set(candidates.filter((r) => (r.cards.prompt_type === WHY_TYPE ? recallWaiting : stepsWaiting).has(r.cards.lesson_id))' 'return new Set(candidates.filter(() => stepsWaiting.size > 0)'
plant why_never_waits "$L" '.in("cards.prompt_type", [WHY_TYPE, SCENARIO_TYPE])' '.in("cards.prompt_type", [SCENARIO_TYPE])'
plant why_waits_for_itself "$L" 'r.cards.prompt_type === WHY_TYPE ? recallWaiting : stepsWaiting' 'r.cards.prompt_type === WHY_TYPE ? stepsWaiting : stepsWaiting'
plant queue_not_filtered "$B" '(!held.has(e.cardId) && ++fresh <= limits.limitNew)' '(++fresh <= limits.limitNew)'
plant queue_not_asked_for_more "$B" 'Math.min(limits.limitNew + held.size, PAGE_ROWS)' 'limits.limitNew'
plant queue_no_cap "$B" 'Math.min(limits.limitNew + held.size, PAGE_ROWS)' 'limits.limitNew + held.size'
plant queue_over_the_limit "$B" '(!held.has(e.cardId) && ++fresh <= limits.limitNew)' '!held.has(e.cardId)'
plant count_includes_waiting "$B" 'return Math.max(0, all - (await fetchHeldCardIds(client, userId)).size);' 'return all;'
plant session_skips_the_rule "$B" 'const entries = await fetchSessionQueue(client, input.userId, limits);' 'const entries = await fetchQueueEntries(client, limits);'
plant home_counts_waiting "$H" '    countIntroducibleNewCards(supabase, user.id),' '    (await import("@/lib/self-mastery/session/build-session")).countNewCards(supabase, user.id),'
plant book_not_owner_checked "$S" '.eq("id", bookId).eq("user_id", userId).eq("status", "ready")' '.eq("id", bookId).eq("status", "ready")'
plant book_hidden_allowed "$S" '.eq("status", "ready").is("deleted_at", null).maybeSingle()' '.eq("status", "ready").maybeSingle()'
plant book_unfinished_allowed "$S" '.eq("user_id", userId).eq("status", "ready")' '.eq("user_id", userId)'
plant archived_lessons_too "$S" '    .eq("status", "active")
' ''
plant paused_lesson_written "$S" ' || c.suspended_at !== null' ''
plant lesson_with_scenario_written "$S" 'c.prompt_type === "application" || ' ''
plant more_than_five "$S" 'missing.slice(0, MAX_PER_RUN)' 'missing'
plant no_time_budget "$S" 'if (now() - started > RUN_BUDGET_MS) break;' ''
plant limit_called_unavailable "$S" 'reply.monthlyCapBlocked ? "limit"' 'reply.monthlyCapBlocked ? "unavailable"'
plant goes_on_after_refusal "$S" 'if (!reply.ok) return end(' 'if (!reply.ok) continue; if (0) return end('
plant gateway_retries "$S" 'timeoutMs: TIMEOUT_MS, retry: { maxAttempts: 1 } }' 'timeoutMs: TIMEOUT_MS }'
plant expensive_model "$S" '{ tier: "cheap", json: true' '{ tier: "capable", json: true'
plant title_in_question_ok "$S" 'if (prompt.toLowerCase().includes(lesson.title.trim().toLowerCase())) return null;' ''
plant claim_leak_ok "$S" '  if (!passesAntiLeak({ promptType: "application", prompt, answer: lesson.core_claim }).passed) return null;
' ''
plant not_a_question_ok "$S" '!prompt.endsWith("?") || ' ''
plant answer_without_idea "$S" 'const answer = `The idea: ${lesson.title.trim().replace(/[.!?]+$/, "")}. ${body}`;' 'const answer = body;'
plant lesson_can_close_tag "$S" '.replace(/<\/?\s*lesson\b[^>]*>/gi, "")' ''
plant about_can_close_tag "$S" '.replace(/</g, "\\u003c")' ''
plant about_unread_writes_anyway "$S" 'const saved = await loadAbout(client, userId);' 'const saved = await loadAbout(client, userId).catch(() => ({ available: false as const }));'
plant double_card "$S" 'if ((existing.data ?? []).length > 0) return "already";' ''
plant half_card_left "$S" '    await client.from("cards").delete().eq("id", inserted.data.id).eq("user_id", userId);
' ''
plant no_schedule_row "$S" 'const state = await client.from("card_states").insert({ card_id: inserted.data.id, user_id: userId, book_id: bookId, state: "new" });' 'const state = { error: null };'
plant odd_id_accepted "$A" 'if (!id) return { status: "error" };' ''
plant no_redraw "$A" 'if (run.status === "ran" && run.written > 0) revalidatePath(`/library/${id}`);' ''
plant offline_sends "$W" 'navigator.onLine === false' 'navigator.onLine === undefined'
plant screen_says_other_number "$W" 'export const PER_PRESS = 5;' 'export const PER_PRESS = 10;'
plant no_settings_link "$W" 'setNoKey(run.status === "ran" && run.stopped === "no_key");' ''
plant short_time_limit "$W" 'timeoutMs: SLOW_SAVE_TIMEOUT_MS,' 'timeoutMs: 5000,'
plant late_answer_dropped "$W" 'if (late.ok) answered(late.value);' ''
plant failure_not_shown "$W" 'else setProblem(outcome);' ''
plant page_breaks_when_count_fails "$V" 'await countLessonsWithoutScenario(bookId).catch(() => 0)' 'await countLessonsWithoutScenario(bookId)'

echo "scenario plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
