#!/bin/bash
# Planted mistakes for the global stylesheet: break ONE rule (the file is restored from a saved copy after each run) and confirm a test FAILS.
#   agent-job test -- scripts/style-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
CSS=app/globals.css
ORIG=$(mktemp); cp "$CSS" "$ORIG"
trap 'cp "$ORIG" "$CSS"; rm -f "$ORIG"' EXIT
trap 'exit 130' INT TERM
bad=0; n=0
run_tests() { npx vitest run __tests__/global-styles.test.ts 2>&1; }
plant() { # name old new
  local name="$1" old="$2" new="$3"
  n=$((n + 1))
  if ! python3 - "$CSS" "$old" "$new" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) < 1: sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); return; fi
  out=$(run_tests); rc=$?
  cp "$ORIG" "$CSS"
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-160)
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $name: RUN FAILED WITH NO FAILING TEST (not counted)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $first"; fi
}
out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run: passes"
DEFAULT='@layer base {
  * {
    border-color: var(--border);
  }
}'
plant default_outside_the_layers "$DEFAULT" '* {
  border-color: var(--border);
}'
plant default_in_the_utilities_layer "$DEFAULT" '@layer utilities {
  * {
    border-color: var(--border);
  }
}'
plant default_gone "$DEFAULT" ''
plant another_colour_outside_the_layers 'body {' '[data-slot="card"] {
  border-color: var(--ring);
}

body {'
plant one_side_outside_the_layers 'body {' 'nav {
  border-top-color: var(--ring);
}

body {'
echo "style plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
