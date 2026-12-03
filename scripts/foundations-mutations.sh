#!/bin/bash
# Planted mistakes for card F20's rules about who may read or change rows, and about what costs money: break ONE rule and confirm a test FAILS. "unit" plants
# run the unit tests (no Docker); "stack" plants run the database test and need the stack, so they run only inside scripts/test-promotions.sh with
# ULM_PR_FOUNDATIONS_MUTATIONS=1. The clean run must pass first. Every plant must be found exactly once.
#   agent-job test -- scripts/foundations-mutations.sh                                 unit plants
#   ULM_PR_FOUNDATIONS_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh        stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/foundations lib/self-mastery/compare components/self-mastery/__tests__/foundations.test.tsx)
STACK=(integration-promotions/foundations.itest.ts)
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi
bad=0; n=0
ORIG=$(mktemp); PLANTED=$(mktemp)
CUR=""
# a restore that fails (a full disk, say) must never pass quietly: the planted mistake is still in the file. The saved copy is then kept and named.
restore() {
  [ -z "$CUR" ] && return 0
  if ! cp "$ORIG" "$CUR" || ! cmp -s "$ORIG" "$CUR"; then echo "COULD NOT RESTORE $CUR: A PLANTED MISTAKE IS STILL IN IT. Saved copy: $ORIG"; trap - EXIT; exit 1; fi
  CUR=""
}
trap 'restore; rm -f "$ORIG" "$PLANTED"' EXIT
trap 'exit 130' INT TERM

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts --reporter=verbose "${STACK[@]}" 2>&1
  else npx vitest run --reporter=verbose "${UNIT[@]}" 2>&1; fi
}
change() { # from-file to-file old new
  python3 - "$@" <<'PY'
import sys
src, dst, old, new = sys.argv[1:5]
s = open(src).read()
if s.count(old) != 1:
    sys.exit(1)
open(dst, "w").write(s.replace(old, new, 1))
PY
}
# a run that fails without a failing test (a file that no longer loads, say) proves nothing
verdict() { # name rc output
  local first
  first=$(echo "$3" | grep -m1 -E '×' | cut -c1-170)
  if [ "$2" -eq 0 ]; then echo "PLANT $1 ($MODE): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1 ($MODE): RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$3" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1 ($MODE): caught -> $first"; fi
}
wanted() { [ -z "${ONLY:-}" ] || [[ ",$ONLY," == *",$1,"* ]]; }
one() { # name file old new
  wanted "$1" || return 0
  n=$((n + 1))
  cp "$2" "$ORIG" && cmp -s "$2" "$ORIG" || { echo "PLANT $1: COULD NOT SAVE A COPY OF $2; nothing planted"; exit 1; }
  CUR="$2"
  if ! change "$ORIG" "$2" "$3" "$4"; then echo "PLANT $1: PATTERN NOT FOUND (or found more than once)"; bad=$((bad + 1)); restore; return; fi
  out=$(run_tests); rc=$?; restore
  verdict "$1" $rc "$out"
}
plant() { # name file old new : unit
  [ "$MODE" = unit ] && one "$@"
  return 0
}
splant() { # name file old new : database test
  [ "$MODE" = stack ] && one "$@"
  return 0
}

MIG=supabase/migrations/20261203001000_prerequisites_and_comparisons.sql
FIND=lib/self-mastery/foundations/find.ts
CMP=lib/self-mastery/compare/compare.ts
CRULES=lib/self-mastery/compare/rules.ts
FPANEL=components/self-mastery/foundations-panel.tsx
CPANEL=components/self-mastery/concept-compare.tsx

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -25; exit 1; }
echo "clean run ($MODE): passes"

# ---- what costs money, and whose rows are sent ----
plant find_tries_again "$FIND" 'retry: { maxAttempts: 1 }' 'retry: { maxAttempts: 2 }'
plant find_without_claim "$FIND" '    if (got !== "claimed") return failed(WORDS[got]);
' ''
plant find_long_book "$FIND" '  if (ideas.length > MAX_IDEAS) return failed(WORDS.too_many);
' ''
plant find_anyones_book "$FIND" '.eq("id", bookId).eq("user_id", userId).eq("status", "ready")' '.eq("id", bookId).eq("status", "ready")'
plant compare_tries_again "$CMP" 'retry: { maxAttempts: 1 }' 'retry: { maxAttempts: 2 }'
plant compare_without_claim "$CMP" '    if (got !== "claimed") return failed(WORDS[got]);
' ''
plant compare_too_many "$CMP" '  if (ids.length > MAX_LESSONS) return failed(WORDS.too_many);
' ''
plant compare_anyones_lessons "$CMP" '    .eq("user_id", userId)
' ''
plant find_pressed_offline "$FPANEL" 'disabled={!online || busy}' 'disabled={busy}'
plant compare_button_without_key "$CPANEL" ') : hasKey ? (' ') : true ? ('
# a deleted lesson takes its reason with it: counting the reasons would show an old verdict over three books as one over the two left
plant old_verdict_after_delete "$CRULES" 'found.lessons === lessonIds.length' 'found.reasons.size === lessonIds.length'

splant db_old_verdict_after_delete "$CRULES" 'found.lessons === lessonIds.length' 'found.reasons.size === lessonIds.length'
# ---- the app's own reads where no row rule applies (the server key) ----
splant db_find_anyones_book "$FIND" '.eq("id", bookId).eq("user_id", userId).eq("status", "ready")' '.eq("id", bookId).eq("status", "ready")'
splant db_compare_anyones_lessons "$CMP" '    .eq("user_id", userId)
' ''

if [ "$MODE" = stack ]; then
  apply() { docker exec -i "$ULM_PR_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1; }
  fileplant() { # name old new : the database file with ONE change, applied to the running database; the real file is applied again afterwards
    wanted "$1" || return 0
    n=$((n + 1))
    if ! change "$MIG" "$PLANTED" "$2" "$3"; then echo "PLANT $1: PATTERN NOT FOUND (or found more than once)"; bad=$((bad + 1)); return; fi
    apply < "$PLANTED" >/dev/null 2>&1 || { echo "PLANT $1: THE PLANTED FILE DID NOT APPLY"; bad=$((bad + 1)); apply < "$MIG" >/dev/null 2>&1; return; }
    out=$(run_tests); rc=$?
    restored=$(apply < "$MIG" 2>&1) || { echo "PLANT $1: COULD NOT RESTORE"; echo "$restored" | tail -5; exit 1; }
    verdict "$1" $rc "$out"
  }
  sqlplant() { # name sql-that-weakens [sql-that-undoes-before-the-file-is-applied-again]
    wanted "$1" || return 0
    n=$((n + 1))
    echo "$2" | apply >/dev/null || { echo "PLANT $1: SQL FAILED"; bad=$((bad + 1)); return; }
    out=$(run_tests); rc=$?
    { echo "${3:-select 1};"; cat "$MIG"; } | apply >/dev/null 2>&1 || { echo "PLANT $1: COULD NOT RESTORE"; exit 1; }
    verdict "$1" $rc "$out"
  }
  for t in book_prerequisites lesson_prerequisites concept_comparisons comparison_reasons; do
    sqlplant "sql_everyone_reads_$t" "alter policy ${t}_own_row on public.$t using (true) with check (true)"
    sqlplant "sql_connector_$t" "drop policy ${t}_no_connector on public.$t"
    sqlplant "sql_signed_out_reads_$t" "grant select on public.$t to anon"
  done
  sqlplant sql_head_may_move "grant update on public.book_prerequisites to authenticated"
  sqlplant sql_link_may_change "grant update on public.lesson_prerequisites to authenticated"
  sqlplant sql_signed_out_claims "grant execute on function public.claim_prerequisites(uuid, uuid), public.claim_comparison(uuid, uuid) to anon"
  fileplant claim_binned_book "and status = 'ready' and deleted_at is null) then
    raise exception 'claim_prerequisites" "and status = 'ready') then
    raise exception 'claim_prerequisites"
  fileplant save_binned_book "and status = 'ready' and deleted_at is null) then
    raise exception 'save_prerequisites" "and status = 'ready') then
    raise exception 'save_prerequisites"
  fileplant claim_twice "    return 'busy';
  end if;
  insert into public.book_prerequisites" "    null;
  end if;
  insert into public.book_prerequisites"
  fileplant compare_claim_twice "    return 'busy';
  end if;
  insert into public.concept_comparisons" "    null;
  end if;
  insert into public.concept_comparisons"
  fileplant compare_claim_binned "where l.id = p_anchor and l.user_id = caller and l.status = 'active' and b.status = 'ready' and b.deleted_at is null) then" "where l.id = p_anchor and l.user_id = caller and l.status = 'active' and b.status = 'ready') then"
  fileplant compare_save_binned "    join public.books b on b.id = l.book_id and b.user_id = caller and b.status = 'ready' and b.deleted_at is null;" "    join public.books b on b.id = l.book_id and b.user_id = caller and b.status = 'ready';"
  fileplant compare_save_anyones "    join public.lessons l on l.id = r.lesson_id and l.user_id = caller and l.status = 'active'
    join public.books b on b.id = l.book_id and b.user_id = caller" "    join public.lessons l on l.id = r.lesson_id and l.status = 'active'
    join public.books b on b.id = l.book_id"
fi
echo "$MODE plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
