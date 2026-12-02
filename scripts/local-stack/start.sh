#!/bin/bash
# The whole app on this Mac against a throwaway local stack, for a real-browser check later. Nothing real is used: no real project, no real
# keys, no paid service, no hosting. Docker runs the database (Postgres from the Supabase image with every migration), the real sign-in
# service (GoTrue) and the real API (PostgREST). A small Node gateway (gateway.mjs) is the one address the app talks to: it adds Storage
# (in memory), a FAKE AI service, an email sink and the email templates. The app runs with `next dev` on this machine.
#
#   scripts/local-stack/start.sh          start everything, print the address
#   scripts/local-stack/stop.sh           stop and remove only what this script started
#   scripts/local-stack/smoke.mjs         does every page answer, does the sign-in wall hold
#
# Settings (all optional): ULM_LS_SUFFIX (a second stack side by side, e.g. -b), ULM_LS_APP_PORT (3101), ULM_LS_GATEWAY_PORT (54703),
# ULM_LS_AUTH_PORT (54701), ULM_LS_REST_PORT (54702), ULM_LS_SMTP_PORT (54704), ULM_LS_AUTOCONFIRM=1 (new people need no email click;
# the default asks for the click, like a real project with "Confirm email" on), ULM_LS_ALLOW_EXTERNAL=1 (let the app reach the internet).
# Run it in the background through agent-job if you like: it takes a few minutes the first time (the app compiles on its first request).
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"

SUF=${ULM_LS_SUFFIX:-}
STATE=${ULM_LS_STATE_DIR:-.local-stack$SUF}
APP_PORT=${ULM_LS_APP_PORT:-3101}; GW_PORT=${ULM_LS_GATEWAY_PORT:-54703}; AUTH_PORT=${ULM_LS_AUTH_PORT:-54701}; REST_PORT=${ULM_LS_REST_PORT:-54702}; SMTP_PORT=${ULM_LS_SMTP_PORT:-54704}
NET=ulm-ls-net$SUF; DB=ulm-ls-db$SUF; AUTH=ulm-ls-auth$SUF; REST=ulm-ls-rest$SUF
IMAGE=${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}
# Made-up values for this throwaway stack only. None of them is a real key.
JWT_SECRET="local-stack-jwt-secret-0123456789-abcdefghijklmnop"
ENC_SECRET="local-stack-encryption-secret-0123456789-abcdefgh"
INGEST_SECRET="local-stack-ingestion-secret-9876543210-zyxwvuts"

die() { echo "ERROR: $*" >&2; exit 1; }
command -v docker >/dev/null && docker info >/dev/null 2>&1 || die "Docker is not running."
for p in "$APP_PORT" "$GW_PORT" "$AUTH_PORT" "$REST_PORT" "$SMTP_PORT"; do
  lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1 && die "port $p is already in use (set ULM_LS_*_PORT to other numbers, or run scripts/local-stack/stop.sh)"
done
docker ps -a --format '{{.Names}}' | grep -qxE "$DB|$AUTH|$REST" && die "containers named $DB / $AUTH / $REST already exist: run scripts/local-stack/stop.sh first"
[ -d node_modules ] || die "node_modules is missing: run npm ci first"
mkdir -p "$STATE"
: > "$STATE/outgoing.log"; : > "$STATE/ai-calls.log"

sign_jwt() { # role -> HS256 token (ten years), signed with the local secret
  JWT_SECRET="$JWT_SECRET" node -e '
    const c=require("node:crypto"),b=(o)=>Buffer.from(JSON.stringify(o)).toString("base64url");
    const h=b({alg:"HS256",typ:"JWT"}),p=b({role:process.argv[1],iss:"local-stack",iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+315360000});
    process.stdout.write(h+"."+p+"."+c.createHmac("sha256",process.env.JWT_SECRET).update(h+"."+p).digest("base64url"));' "$1"
}
ANON=$(sign_jwt anon); SERVICE=$(sign_jwt service_role)
# The app is opened as "localhost": a dev server bound to 127.0.0.1 builds its own redirect addresses (the emailed links) with the host "localhost",
# so the browser must use that same name or the sign-in cookie would belong to another host.
GW_URL="http://127.0.0.1:$GW_PORT"; APP_URL="http://localhost:$APP_PORT"

echo "== 1/6 database (Postgres with every migration)"
docker network create "$NET" >/dev/null || die "could not create the network"
docker run -d --name "$DB" --network "$NET" --add-host host.docker.internal:host-gateway -e POSTGRES_PASSWORD=local-only "$IMAGE" >/dev/null || die "could not start the database"
for _ in $(seq 1 90); do docker exec "$DB" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
sleep 10
admin() { docker exec -i -e PGPASSWORD=local-only "$DB" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
pg() { docker exec -i "$DB" psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
admin < supabase/tests/local-stubs.sql || die "the storage stand-in did not apply"
# this image's auth.uid() is an older copy that reads a legacy setting; a real project's reads the verified claims
admin <<'SQL' || die "role setup failed"
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
alter role authenticator with password 'local-only';
alter role supabase_auth_admin with password 'local-only';
SQL
for f in supabase/migrations/*.sql; do pg < "$f" > /dev/null 2>&1 || die "the migration did not apply: $f"; echo "   applied $f"; done
# the database timer that drives book processing finds the app through the vault (docs/SETUP.md section 5); here it goes through the gateway (/_app), which forwards to the app on this machine
pg -c "select vault.create_secret('http://host.docker.internal:$GW_PORT/_app', 'app_url'); select vault.create_secret('$INGEST_SECRET', 'self_mastery_ingestion_secret');" > /dev/null || die "could not set the timer's vault secrets"

echo "== 2/6 gateway (storage, fake AI, mail sink)"
ULM_LS_APP_PORT=$APP_PORT ULM_LS_GATEWAY_PORT=$GW_PORT ULM_LS_AUTH_PORT=$AUTH_PORT ULM_LS_REST_PORT=$REST_PORT ULM_LS_SMTP_PORT=$SMTP_PORT ULM_LS_APP_URL=$APP_URL ULM_LS_STATE_DIR=$STATE \
  nohup node scripts/local-stack/gateway.mjs > "$STATE/gateway.log" 2>&1 &
echo $! > "$STATE/gateway.pid"
for _ in $(seq 1 30); do curl -s -o /dev/null "$GW_URL/__health" && break; sleep 1; done
curl -s "$GW_URL/__health" | grep -q ok || die "the gateway did not start (see $STATE/gateway.log)"

echo "== 3/6 sign-in service and API"
AUTOCONFIRM=false; [ "${ULM_LS_AUTOCONFIRM:-}" = "1" ] && AUTOCONFIRM=true
docker run -d --name "$AUTH" --network "$NET" --add-host host.docker.internal:host-gateway -p "127.0.0.1:$AUTH_PORT:9999" \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL="$GW_URL" \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:local-only@$DB:5432/postgres" \
  -e GOTRUE_SITE_URL="$APP_URL" -e GOTRUE_URI_ALLOW_LIST="$APP_URL/**" -e GOTRUE_JWT_SECRET="$JWT_SECRET" -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_DISABLE_SIGNUP=false -e GOTRUE_MAILER_AUTOCONFIRM="$AUTOCONFIRM" \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_PASSWORD_MIN_LENGTH=8 -e GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 \
  -e GOTRUE_SMTP_HOST=host.docker.internal -e GOTRUE_SMTP_PORT="$SMTP_PORT" -e GOTRUE_SMTP_ADMIN_EMAIL=local@example.test -e GOTRUE_SMTP_SENDER_NAME=ULM-local \
  -e GOTRUE_MAILER_TEMPLATES_CONFIRMATION="http://host.docker.internal:$GW_PORT/templates/confirm.html" \
  -e GOTRUE_MAILER_TEMPLATES_RECOVERY="http://host.docker.internal:$GW_PORT/templates/recovery.html" \
  supabase/gotrue:v2.170.0 >/dev/null || die "could not start the sign-in service"
docker run -d --name "$REST" --network "$NET" -p "127.0.0.1:$REST_PORT:3000" \
  -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$JWT_SECRET" postgrest/postgrest:v12.2.3 >/dev/null || die "could not start the API"
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$AUTH_PORT/health" && curl -s -o /dev/null "http://127.0.0.1:$REST_PORT/" && break; sleep 1; done
curl -s "http://127.0.0.1:$AUTH_PORT/health" | grep -qi "gotrue\|version" || die "the sign-in service did not come up (docker logs $AUTH)"

echo "== 4/6 two made-up people"
# Test values for this throwaway stack only; kept in a file that git ignores. They are created already confirmed.
cat > "$STATE/people.json" <<JSON
{
  "a": { "email": "ana@local.test", "password": "Local-Stack-Ana-1234" },
  "b": { "email": "ben@local.test", "password": "Local-Stack-Ben-1234" }
}
JSON
for who in a b; do
  email=$(node -p "require('./$STATE/people.json').$who.email"); pw=$(node -p "require('./$STATE/people.json').$who.password")
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$AUTH_PORT/admin/users" -H "authorization: Bearer $SERVICE" -H 'content-type: application/json' \
    -d "{\"email\":\"$email\",\"password\":\"$pw\",\"email_confirm\":true}")
  [ "$code" = "200" ] || die "could not create $email (HTTP $code)"
  echo "   created $email"
done

echo "== 5/6 settings for the app"
cat > "$STATE/env" <<ENV
NEXT_PUBLIC_SUPABASE_URL=$GW_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON
SUPABASE_SERVICE_ROLE_KEY=$SERVICE
API_KEY_ENCRYPTION_SECRET=$ENC_SECRET
SELF_MASTERY_INGESTION_SECRET=$INGEST_SECRET
SELF_MASTERY_DEV_PROVIDER_URL=$GW_URL/ai/v1
ULM_LS_AI_URL=$GW_URL/ai
ULM_LS_STATE_DIR=$STATE
ULM_LS_ALLOW_EXTERNAL=${ULM_LS_ALLOW_EXTERNAL:-0}
NEXT_TELEMETRY_DISABLED=1
ENV
cat > "$STATE/ports.env" <<PORTS
APP_URL=$APP_URL
GATEWAY_URL=$GW_URL
AUTH_URL=http://127.0.0.1:$AUTH_PORT
REST_URL=http://127.0.0.1:$REST_PORT
MAIL_URL=$GW_URL/mail
STATE=$STATE
PORTS

echo "== 6/6 the app (next dev on port $APP_PORT; the first request compiles, so the first page is slow)"
set -m
( set -a; . "./$STATE/env"; set +a; export NODE_OPTIONS="--require $PWD/scripts/local-stack/preload-fetch.cjs"; exec ./node_modules/.bin/next dev -p "$APP_PORT" -H 127.0.0.1 ) > "$STATE/app.log" 2>&1 &
echo $! > "$STATE/app.pid"
set +m
for _ in $(seq 1 120); do curl -s -o /dev/null "$APP_URL/api/health" && break; sleep 2; done
curl -s "$APP_URL/api/health" | grep -q ok || die "the app did not answer (see $STATE/app.log)"

# Uploads are offered only while the book-processing timer has recently called the app (a heartbeat, docs/SETUP.md). The database timer does it
# within a few minutes; one call with the secret now means the upload button is there from the start.
curl -s -o /dev/null -X POST "$APP_URL/api/self-mastery/ingestion/step" -H "authorization: Bearer $INGEST_SECRET" -H 'content-type: application/json' -d '{}' || true

python3 scripts/local-stack/make-sample-book.py "$STATE" > /dev/null && echo "   made $STATE/sample-book.pdf and sample-book.txt (a small invented book, for the upload check)"

cat <<DONE

The stack is up.
  App:        $APP_URL            (use exactly this address, not 127.0.0.1)
  Mail:       $GW_URL/mail        (every email the sign-in service "sent", with clickable links)
  People:     $STATE/people.json  (two made-up test people, already confirmed; a new sign-up needs the emailed link unless ULM_LS_AUTOCONFIRM=1)
  Sample book: $STATE/sample-book.pdf (and .txt): a small invented book to upload
  Logs:       $STATE/app.log, gateway.log; fake AI calls: $STATE/ai-calls.log; refused outside calls: $STATE/outgoing.log
  Check:      node scripts/local-stack/smoke.mjs
  Stop:       scripts/local-stack/stop.sh
DONE
