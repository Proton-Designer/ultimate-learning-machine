#!/bin/bash
# Planted mistakes for account deletion: break ONE rule in the app's code (the file is restored after each run) and confirm the
# account test FAILS. Runs inside scripts/test-delete-account.sh (ULM_DA_MUTATIONS=1), on the stack that script started.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
CORE=lib/account/delete-account.ts
ACTION="app/(app)/settings/account-actions.ts"
bad=0; n=0
ORIG=$(mktemp)

plant() { # name file old new
  local name="$1" file="$2" old="$3" new="$4"
  n=$((n + 1))
  cp "$file" "$ORIG"
  if ! python3 - "$file" "$old" "$new" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) != 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); cp "$ORIG" "$file"; return; fi
  out=$(npx vitest run --config vitest.delete-account.config.ts 2>&1); rc=$?
  cp "$ORIG" "$file"
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the account test still passes)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-170)"; fi
}

# the clean run must pass first, or "caught" means nothing
out=$(npx vitest run --config vitest.delete-account.config.ts 2>&1); rc=$?
if [ $rc -ne 0 ]; then echo "THE CLEAN RUN FAILED (exit $rc)"; echo "$out" | tail -30; exit 1; fi
echo "clean run: passes"

plant order_purge_before_list "$CORE" "    await deps.ops.saveCleanupList();
  } catch (e) {" "    /* moved after the purge */
  } catch (e) {"
plant id_from_the_form "$ACTION" "accountServerOps(user.id)" 'accountServerOps(String(form.get("userId") || user.id))'
plant password_not_checked "$CORE" "  if (!passwordRight) return fail(DELETE_MESSAGES.passwordWrong);" "  void passwordRight;"
plant tries_not_enforced "$CORE" "    if (!permit.allowed) return fail(DELETE_MESSAGES.tooManyTries);" "    void permit;"
plant files_removed_before_purge "$CORE" "  // 6. the purge: the account and all its data, or nothing
  try {
    await deps.ops.purge();" "  // 6. the purge: the account and all its data, or nothing
  await deps.ops.removeFiles();
  try {
    await deps.ops.purge();"
plant try_counter_not_forgotten "$CORE" "  await deps.ops.forgetTries();
" ""
# (success without confirming the account is gone, and ending other sessions, are covered by the unit tests: here the purge itself ends every session and the auth service always confirms)
rm -f "$ORIG"
echo "PLANTED MISTAKES: $n tried, $bad not caught"
[ $bad -eq 0 ]
