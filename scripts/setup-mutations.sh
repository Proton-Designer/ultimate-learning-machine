#!/bin/bash
# Planted mistakes for card 13a (settings check, health address, safety headers): break ONE thing in the
# code (restored from a saved copy after each run) and confirm a test FAILS. No Docker. The clean run must pass first.
#   agent-job test -- scripts/setup-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
TESTS=(lib/config lib/security lib/auth app/api/health __tests__/proxy.test.ts scripts/__tests__/check-settings.test.ts)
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

C=lib/config/settings-check.ts
ST=lib/config/start-check.ts
H=app/api/health/route.ts
R=lib/auth/route-access.ts
G=lib/auth/source-guards.ts
HD=lib/security/headers.ts
NC=next.config.ts
SC=scripts/check-settings.ts
PX=proxy.ts

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run: passes"

# settings check: one plant per rule
plant url_any_scheme "$C" 'if (u.protocol !== "http:" && u.protocol !== "https:") return' 'if (false) return'
plant empty_counts_as_present "$C" 'return v === undefined || v === "" ? null : v;' 'return v === undefined ? null : v;'
plant spaces_allowed "$C" 'if (/\s/.test(v)) return { name, kind: "has_spaces" };
  if (PLACEHOLDERS' 'if (PLACEHOLDERS'
plant url_spaces_allowed "$C" '  if (/\s/.test(v)) return { name, kind: "has_spaces" };
  try {' '  try {'
plant placeholder_allowed "$C" 'if (PLACEHOLDERS.has(v.toLowerCase())) return { name, kind: "looks_like_a_placeholder" };' ''
plant placeholder_case_sensitive "$C" 'PLACEHOLDERS.has(v.toLowerCase())' 'PLACEHOLDERS.has(v)'
plant key_min_length "$C" 'export const KEY_MIN_LENGTH = 20;' 'export const KEY_MIN_LENGTH = 1;'
plant secret_min_length "$C" 'export const SECRET_MIN_LENGTH = 32;' 'export const SECRET_MIN_LENGTH = 16;'
plant secret_min_length_off_by_one "$C" 'if (v.length < minLength) return' 'if (v.length <= minLength) return'
plant service_same_as_anon_allowed "$C" '    [SERVICE_KEY, ANON_KEY],
' ''
plant timer_same_as_encryption_allowed "$C" '    [INGESTION_SECRET, ENCRYPTION_SECRET],
' ''
plant same_reported_even_if_bad "$C" 'if (present(env, a) !== null && !bad.has(a) && !bad.has(b) && env[a] === env[b])' 'if (present(env, a) !== null && env[a] === env[b])'
plant ingestion_secret_not_required "$C" 'add(checkText(env, INGESTION_SECRET, SECRET_MIN_LENGTH));' ''
plant encryption_secret_not_required "$C" 'add(checkText(env, ENCRYPTION_SECRET, SECRET_MIN_LENGTH));' ''
plant service_key_not_required "$C" 'add(checkText(env, SERVICE_KEY, KEY_MIN_LENGTH));' ''
plant anon_key_not_required "$C" 'add(checkText(env, ANON_KEY, KEY_MIN_LENGTH));' ''
plant url_not_required "$C" 'add(checkUrl(env, URL_SETTING));' ''
plant optional_number_allows_zero "$C" 'Number(v) < 1) return' 'Number(v) < 0) return'
plant optional_number_allows_text "$C" 'if (!/^[0-9]+$/.test(v) || !Number.isSafeInteger(Number(v)) ||' 'if (!Number.isSafeInteger(Number(v)) ||'
plant optional_empty_allowed "$C" 'if (v === undefined) return null;
  if (!/^[0-9]+$/' 'if (v === undefined || v === "") return null;
  if (!/^[0-9]+$/'
plant optional_bool_unchecked "$C" 'add(checkOptionalBool(env, "SELF_MASTERY_GC_BOOK_PDF"));' ''
plant optional_bool_accepts_yes "$C" 'if (v !== "true" && v !== "false") return' 'if (v !== "true" && v !== "false" && v !== "yes") return'
plant concurrency_unchecked "$C" 'add(checkOptionalNumber(env, "SELF_MASTERY_INGESTION_CONCURRENCY"));' ''
plant book_max_unchecked "$C" 'add(checkOptionalNumber(env, "BOOK_MAX_UPLOAD_BYTES"));' ''
plant value_printed_in_report "$C" 'const lines = describeProblems(problems);' 'const lines = problems.map((p) => `${p.name} ${PROBLEM_TEXT[p.kind]} ${env[p.name]}`);'
plant describe_shows_value_via_other "$C" 'other: b });' 'other: env[b] });'
plant report_count_wrong "$C" 'problems.length === 1 ? "" : "s"' 'problems.length === 1 ? "s" : ""'
plant ok_when_problems "$C" 'if (problems.length === 0) return { ok: true,' 'if (problems.length >= 0) return { ok: true,'
plant required_list_missing_a_name "$C" 'export const REQUIRED_SETTINGS: readonly string[] = [URL_SETTING, ANON_KEY, SERVICE_KEY, ENCRYPTION_SECRET, INGESTION_SECRET];' 'export const REQUIRED_SETTINGS: readonly string[] = [URL_SETTING, ANON_KEY, SERVICE_KEY, ENCRYPTION_SECRET];'

# start-up check
plant start_checks_in_tests "$ST" 'if (env.NODE_ENV !== "production") return false;' ''
plant start_throws "$ST" '  } catch {
    return false;
  }' '  } finally {
  }'
plant start_logs_when_fine "$ST" 'if (!report.ok) log(report.text);' 'log(report.text);'
plant start_never_logs "$ST" 'if (!report.ok) log(report.text);' ''
plant start_reports_wrong "$ST" 'return !report.ok;
  } catch' 'return report.ok;
  } catch'

# command
plant command_always_succeeds "$SC" 'process.exitCode = report.ok ? 0 : 1;' 'process.exitCode = 0;'
plant command_prints_env "$SC" 'console.log(report.text);' 'console.log(report.text, process.env.API_KEY_ENCRYPTION_SECRET);'

# health address
plant health_extra_field "$H" '{ status: "ok" }' '{ status: "ok", version: "1" }'
plant health_reads_setting "$H" '{ status: "ok" }' '{ status: "ok", url: process.env.NEXT_PUBLIC_SUPABASE_URL }'
plant health_cached "$H" '"no-store"' '"public, max-age=60"'
plant health_not_public "$R" 'export const OPEN_STATUS_ROUTES: readonly string[] = ["/api/health"];' 'export const OPEN_STATUS_ROUTES: readonly string[] = [];'
plant health_prefix_public "$R" 'if (PUBLIC_PAGES.includes(pathname) ||' 'if (pathname.startsWith("/api/health") || PUBLIC_PAGES.includes(pathname) ||'
plant guard_no_env_rule "$G" '/\bprocess\b|\benv\b|' '/\bnever_matches_here\b|'
plant guard_allows_other_imports "$G" 'spec !== "next/server"' 'false'
plant guard_allows_post_on_health "$G" 'if (h.name !== "GET")' 'if (false)'
plant guard_ignores_health_kind "$G" '} else if (OPEN_STATUS_ROUTES.includes(url)) {' '} else if (false) {'

# headers
plant no_frame_header "$HD" '{ key: "X-Frame-Options", value: "DENY" },' ''
plant frame_sameorigin "$HD" 'value: "DENY"' 'value: "SAMEORIGIN"'
plant no_nosniff "$HD" '{ key: "X-Content-Type-Options", value: "nosniff" },' ''
plant no_referrer_policy "$HD" '{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },' ''
plant weak_referrer_policy "$HD" 'value: "strict-origin-when-cross-origin"' 'value: "unsafe-url"'
plant no_permissions_policy "$HD" '{ key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },' ''
plant no_csp "$HD" '{ key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },' ''
plant csp_no_frame_ancestors "$HD" "frame-ancestors 'none'; base-uri" "base-uri"
plant csp_script_src_added "$HD" "object-src 'none'\";" "object-src 'none'; script-src 'self'\";"
plant csp_default_src_added "$HD" "object-src 'none'\";" "object-src 'none'; default-src 'self'\";"
plant hsts_added "$HD" '{ key: "X-Frame-Options", value: "DENY" },' '{ key: "X-Frame-Options", value: "DENY" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },'
plant headers_source_narrow "$HD" 'SECURITY_HEADERS_SOURCE = "/:path*"' 'SECURITY_HEADERS_SOURCE = "/home"'
plant headers_not_wired "$NC" 'async headers() {
    return [{ source: SECURITY_HEADERS_SOURCE, headers: SECURITY_HEADERS.map((h) => ({ ...h })) }];' 'async headers() {
    return [];'
plant powered_by_on "$NC" 'poweredByHeader: false,' 'poweredByHeader: true,'

# 11d: notification settings (the three VAPID settings go together; CRON_SECRET is a real, separate secret) and the /sw.js matcher entry
plant vapid_not_checked "$C" 'problems.push(...checkVapid(env));' ''
plant vapid_partial_allowed "$C" 'if (VAPID_SETTINGS.every((n) => present(env, n) === null)) return [];' 'if (VAPID_SETTINGS.some((n) => present(env, n) === null)) return [];'
plant vapid_empty_is_a_problem "$C" 'if (VAPID_SETTINGS.every((n) => present(env, n) === null)) return [];' ''
plant vapid_missing_not_named "$C" 'if (v === null) problems.push({ name, kind: "missing" });' 'if (v === null) continue;'
plant vapid_spaces_allowed "$C" 'else if (/\s/.test(v)) problems.push({ name, kind: "has_spaces" });' 'else if (false) problems.push({ name, kind: "has_spaces" });'
plant vapid_key_shape_unchecked "$C" '&& !PUSH_KEY_SHAPE.test(v)) problems.push' '&& false) problems.push'
plant vapid_key_shape_loose "$C" 'const PUSH_KEY_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;' 'const PUSH_KEY_SHAPE = /^.{20,200}$/;'
plant vapid_key_min_length "$C" 'const PUSH_KEY_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;' 'const PUSH_KEY_SHAPE = /^[A-Za-z0-9_-]{1,200}$/;'
plant vapid_subject_unchecked "$C" 'else if (name === VAPID_SUBJECT && !/' 'else if (false && !/'
plant vapid_subject_http_allowed "$C" '!/^https:\/\/[^\s]+$/.test(v)) problems.push' '!/^https?:\/\/[^\s]+$/.test(v)) problems.push'
plant vapid_private_same_as_public_allowed "$C" '    [VAPID_PRIVATE, VAPID_PUBLIC],
' ''
plant cron_not_checked "$C" 'add(checkCronSecret(env));' ''
plant cron_length_unchecked "$C" 'checkText(env, CRON_SECRET, SECRET_MIN_LENGTH);' 'checkText(env, CRON_SECRET, 1);'
plant cron_required "$C" 'return present(env, CRON_SECRET) === null ? null : checkText(env, CRON_SECRET, SECRET_MIN_LENGTH);' 'return checkText(env, CRON_SECRET, SECRET_MIN_LENGTH);'
plant cron_same_as_ingestion_allowed "$C" '    [CRON_SECRET, INGESTION_SECRET],
' ''
plant cron_same_as_encryption_allowed "$C" '    [CRON_SECRET, ENCRYPTION_SECRET],
' ''
plant sw_not_in_matcher "$PX" '|sw\\.js$' ''
plant sw_matcher_no_end_anchor "$PX" '|sw\\.js$' '|sw\\.js'
plant sw_matcher_any_folder "$PX" '|sw\\.js$' '|.*sw\\.js$'

echo "PLANTED: $n, PROBLEMS (not caught or pattern not found): $bad"
exit $([ $bad -eq 0 ] && echo 0 || echo 1)
