#!/bin/bash
# Planted mistakes for the tests added in card 12b (forgetTries, verify-password, the server key's name guard): break ONE thing in the
# code (restored from a saved copy after each run) and confirm a test FAILS. No Docker. The clean run must pass first.
#   agent-job test -- scripts/delete-tests-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
TESTS=(lib/account lib/auth/__tests__/service-role-key-name.test.ts)
bad=0; n=0
ORIG=$(mktemp)

run_tests() { npx vitest run "${TESTS[@]}" 2>&1; }

plant() { # name file old new
  local name="$1" file="$2" old="$3" new="$4"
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
  out=$(run_tests); rc=$?
  cp "$ORIG" "$file"
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-150)"; fi
}

plant_file() { # name path content   (a NEW file is added to the real repo, then removed)
  local name="$1" file="$2" content="$3"
  n=$((n + 1))
  mkdir -p "$(dirname "$file")"; printf '%s\n' "$content" > "$file"
  out=$(run_tests); rc=$?
  rm -f "$file"
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-150)"; fi
}

# the key's name is built from two pieces so that this file does not itself hold the whole name (the guard would name it)
KN="SUPABASE_SERVICE_ROLE""_KEY"
S=lib/account/delete-account-server.ts
V=lib/account/verify-password.ts
G=lib/auth/source-guards.ts

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run: passes"

plant forget_tries_everyone_but_nobody "$S" '.delete().eq("bucket_key", triesKey)' '.delete().neq("bucket_key", "")'
plant forget_tries_no_filter "$S" '.delete().eq("bucket_key", triesKey)' '.delete()'
plant forget_tries_whole_limiter "$S" '.delete().eq("bucket_key", triesKey)' '.delete().like("bucket_key", "delete-account:%")'
plant forget_tries_prefix_only "$S" '.delete().eq("bucket_key", triesKey)' '.delete().like("bucket_key", `${triesKey}%`)'

plant verify_other_account_accepted "$V" 'const sameAccount = data.user?.id === expectedUserId;' 'const sameAccount = true;'
plant verify_any_error_is_wrong_password "$V" '    throw new Error(error.message);' '    return false;'
plant verify_rate_limit_is_wrong_password "$V" 'if (error.status === 400 ||' 'if (error.status === 400 || error.status === 429 ||'
plant verify_uses_server_key "$V" 'const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;' "const anonKey = process.env.$KN;"
plant verify_leaves_session_behind "$V" '  await client.auth.signOut({ scope: "local" }).catch(() => undefined);
' ''
plant verify_keeps_a_session "$V" 'persistSession: false' 'persistSession: true'
plant verify_guesses_when_not_configured "$V" '  if (!url || !anonKey) throw new Error("the auth service is not configured");
' ''

plant guard_scan_off "$G" 'if (readFileSync(full, "utf8").includes(SERVICE_ROLE_KEY_NAME)) found.push(rel);' 'if (false) found.push(rel);'
plant guard_skips_lib "$G" 'const KEY_SCAN_SKIP_DIRS = new Set(["node_modules",' 'const KEY_SCAN_SKIP_DIRS = new Set(["lib", "node_modules",'
plant guard_only_typescript "$G" '|json|md|mdx|sh|sql|ya?ml|toml|env|txt|py|css|html)' ')'
plant guard_test_by_substring "$G" 'const isTestFile = (rel: string) => /(?:^|\/)__tests__\//.test(rel) ||' 'const isTestFile = (rel: string) => rel.includes("test") ||'
plant guard_allows_by_file_name "$G" 'SERVICE_ROLE_KEY_NAME_ALLOWED.includes(rel)' 'SERVICE_ROLE_KEY_NAME_ALLOWED.some((a) => rel.endsWith(a.split("/").pop() as string))'
plant guard_allows_a_second_module "$G" '["lib/supabase/service-role.ts", ".env.example", "lib/auth/source-guards.ts"]' '["lib/supabase/service-role.ts", ".env.example", "lib/auth/source-guards.ts", "lib/account/delete-account-server.ts"]'
plant guard_skip_removed "$G" 'isPrivateSettingsFile(rel) || ' ''
plant guard_skips_every_env_file "$G" '(?:\.local|\..+\.local)?$/.test(rel)' '(?:\..+)?$/.test(rel)'
plant_file real_repo_second_reader "lib/zz-planted-reader.ts" "export const k = process.env.$KN;"
plant_file real_repo_name_in_a_component "components/zz-planted.tsx" "// $KN"

rm -f "$ORIG"
echo "PLANTED MISTAKES: $n tried, $bad not caught"
[ $bad -eq 0 ]
