#!/usr/bin/env bash
# Shows each guard of the planted-mistake run FAILING once (and a clean run passing), so the run cannot go green by accident:
#   agent-job test -- scripts/test-mutation-harness.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
printf 'alpha\nbeta\ngamma\n' > "$W/names"
expect() { # label, expected exit (0 / 1), summary text
  printf '%s\n' "$3" > "$W/sum"
  out=$(scripts/check-mutation-summary.sh "$W/names" "$W/sum" 2>&1); rc=$?
  if { [ "$2" = 0 ] && [ "$rc" = 0 ]; } || { [ "$2" = 1 ] && [ "$rc" != 0 ]; }; then echo "  ok: $1 -> exit $rc"; else echo "  WRONG: $1 -> exit $rc (wanted $2)"; echo "$out" | sed 's/^/      /'; bad=1; fi
}
bad=0
CLEAN=$'MUTATION alpha: caught -> x\nMUTATION beta: refused at setup (expected) -> y\nMUTATION gamma: caught -> z'
echo "== the summary check"
expect "clean run passes" 0 "$CLEAN"
expect "a mistake NOT CAUGHT fails" 1 "${CLEAN/caught -> x/NOT CAUGHT (tests still pass)}"
expect "a pattern that matched nothing fails" 1 "${CLEAN/caught -> x/PATTERN NOT FOUND}"
expect "an UNEXPECTED SETUP ERROR fails" 1 "${CLEAN/caught -> z/UNEXPECTED SETUP ERROR: boom (expected: it to apply)}"
expect "SETUP FAILED fails" 1 "${CLEAN/caught -> x/SETUP FAILED (pre-existing objects)}"
expect "a missing setup refusal fails" 1 "${CLEAN/caught -> z/EXPECTED SETUP REFUSAL MISSING (the file applied)}"
expect "a missing result fails" 1 $'MUTATION alpha: caught -> x\nMUTATION beta: caught -> y'
expect "a doubled result fails" 1 "$CLEAN"$'\nMUTATION alpha: caught -> again'
expect "a result for an unlisted name fails" 1 "$CLEAN"$'\nMUTATION delta: caught -> extra'
echo "== only the four named mistakes may be refused at setup, each with its exact error"
n=$(python3 scripts/schema-mutations.py list | while read -r m; do e=$(python3 scripts/schema-mutations.py setup-error "$m"); [ -z "$e" ] || echo "$m"; done | wc -l | tr -d ' ')
if [ "$n" = 4 ]; then echo "  ok: exactly 4 mistakes may be refused at setup"; else echo "  WRONG: $n mistakes may be refused at setup (wanted 4)"; bad=1; fi
echo "== a real run where the setup error is not the one expected must fail (needs Docker)"
out=$(ULM_ONLY="grant_list_typo" ULM_TEST_SETUP_ERROR_OVERRIDE="grant_list_typo|some other error" scripts/test-schema-mutations.sh 2>&1); rc=$?
if [ "$rc" != 0 ] && echo "$out" | grep -q "UNEXPECTED SETUP ERROR" && echo "$out" | grep -q "MUTATION RUN FAILED"; then echo "  ok: wrong setup error -> UNEXPECTED SETUP ERROR, run failed (exit $rc)"; else echo "  WRONG: exit $rc"; echo "$out" | tail -5 | sed 's/^/      /'; bad=1; fi
[ "$bad" -eq 0 ] && echo "MUTATION HARNESS GUARDS OK" || { echo "MUTATION HARNESS GUARDS FAILED"; exit 1; }
