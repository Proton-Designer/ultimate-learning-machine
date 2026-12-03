#!/usr/bin/env bash
# Starts the BUILT app (run `npm run build` first) on a free port with made-up settings and asks it, over http, what it sends:
# the safety headers on a page, a private page, a private API path and the health address, and that the health address says
# only {"status":"ok"} with no sign-in. Nothing real is used: the project address is a closed local port.
set -u
cd "$(dirname "$0")/.."
[ -d .next ] || { echo "no build found: run npm run build first"; exit 2; }
PORT=${ULM_LH_PORT:-$((43000 + RANDOM % 1000))}
LOG=$(mktemp -t ulm-live-headers.XXXXXX)
PROBLEM_LOG=$(mktemp -t ulm-live-headers-problem.XXXXXX)
env NODE_ENV=production \
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-made-up-0123456789 \
"SUPABASE_SERVICE_ROLE""_KEY=service-made-up-0123456789" API_KEY_ENCRYPTION_SECRET=made-up-encryption-secret-0123456789 \
SELF_MASTERY_INGESTION_SECRET=made-up-ingestion-secret-9876543210 \
  npx next start -p "$PORT" >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null; rm -f "$LOG" "$PROBLEM_LOG"' EXIT
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done

fail=0
check() { # name, condition result
  if [ "$2" = ok ]; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi
}
expect_headers() { # path, label
  local h; h=$(curl -s -D - -o /dev/null "http://127.0.0.1:$PORT$1" | tr -d '\r' | tr 'A-Z' 'a-z')
  for want in "x-frame-options: deny" "x-content-type-options: nosniff" "referrer-policy: strict-origin-when-cross-origin" \
              "permissions-policy: camera=(), microphone=(self), geolocation=()" "content-security-policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'"; do
    case "$h" in *"$want"*) check "$2 sends $want" ok ;; *) check "$2 sends $want" bad ;; esac
  done
  case "$h" in *"x-powered-by"*) check "$2 does not send x-powered-by" bad ;; *) check "$2 does not send x-powered-by" ok ;; esac
}
expect_headers /api/health "health"
expect_headers /login "login page"
expect_headers /home "private page (redirect to sign in)"
expect_headers /api/books "private API path (401)"

body=$(curl -s "http://127.0.0.1:$PORT/api/health"); code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health")
[ "$body" = '{"status":"ok"}' ] && check 'health body is exactly {"status":"ok"} with no cookie' ok || check 'health body is exactly {"status":"ok"} with no cookie' bad
[ "$code" = 200 ] && check "health answers 200 without sign-in" ok || check "health answers 200 without sign-in" bad
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health/details")" != 200 ] && check "a longer path under health is not open" ok || check "a longer path under health is not open" bad
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/books")" = 401 ] && check "a private API path still answers 401" ok || check "a private API path still answers 401" bad
login=$(curl -s "http://127.0.0.1:$PORT/login"); case "$login" in *"<form"*|*"password"*) check "the login page still renders" ok ;; *) check "the login page still renders" bad ;; esac
# the settings check at start: with good settings nothing about settings is logged; no value ever appears in the log
grep -q "Settings check" "$LOG" && check "no settings problem logged with good settings" bad || check "no settings problem logged with good settings" ok
for v in made-up-encryption-secret made-up-ingestion-secret service-made-up anon-made-up; do grep -q "$v" "$LOG" && check "log never holds a setting value ($v)" bad || check "log never holds a setting value ($v)" ok; done
echo "LIVE-HEADERS-EXIT $fail"
exit $fail
