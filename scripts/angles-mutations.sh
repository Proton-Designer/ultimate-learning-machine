#!/bin/bash
# Planted mistakes for the row rules of "More on this idea" (card F17): weaken ONE rule of the database file (or one filter of the app's own reading) on the
# local throwaway database and confirm the two-person test FAILS. Runs only inside scripts/test-promotions.sh with ULM_PR_ANGLE_MUTATIONS=1.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
[ -n "${ULM_PR_DB_CONTAINER:-}" ] || { echo "run through scripts/test-promotions.sh with ULM_PR_ANGLE_MUTATIONS=1"; exit 2; }
UNIT=(); STACK=(integration-promotions/angles.itest.ts)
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

MIG=supabase/migrations/20261203000800_lesson_angles.sql
apply() { docker exec -i "$ULM_PR_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1; }

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -25; exit 1; }
echo "clean run: passes"
sqlplant() { # name sql-that-weakens [sql-that-undoes-before-the-file-is-applied-again]
  wanted "$1" || return 0
  n=$((n + 1))
  echo "$2" | apply >/dev/null || { echo "PLANT $1: SQL FAILED"; bad=$((bad + 1)); return; }
  out=$(run_tests); rc=$?
  { echo "${3:-select 1};"; cat "$MIG"; } | apply >/dev/null 2>&1 || { echo "PLANT $1: COULD NOT RESTORE"; exit 1; }
  verdict "$1" $rc "$out"
}
sqlplant everyone_reads "alter policy lesson_angles_own_row on public.lesson_angles using (true) with check (true)"
sqlplant connector_allowed "drop policy lesson_angles_no_connector on public.lesson_angles"
sqlplant connector_may_add "alter policy lesson_angles_no_connector on public.lesson_angles with check (true)"
sqlplant signed_out_reads "grant select on public.lesson_angles to anon"
sqlplant on_anothers_lesson "alter table public.lesson_angles drop constraint lesson_angles_lesson_fkey; alter table public.lesson_angles add constraint lesson_angles_lesson_fkey foreign key (lesson_id) references public.lessons (id) on delete cascade not valid" "delete from public.lesson_angles; alter table public.lesson_angles drop constraint lesson_angles_lesson_fkey; alter table public.lesson_angles add constraint lesson_angles_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade"
sqlplant outlives_lesson "alter table public.lesson_angles drop constraint lesson_angles_lesson_fkey" "delete from public.lesson_angles; alter table public.lesson_angles add constraint lesson_angles_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade"
one read_asks_for_anyone lib/self-mastery/angles/store.ts 'select("lesson_id, kind, content").eq("user_id", userId).in(' 'select("lesson_id, kind, content").in('
echo "plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
