#!/bin/bash
# Account deletion on a LOCAL throwaway stack: Postgres (Supabase image, schema + second migration), the real auth service (GoTrue) and the real
# API (PostgREST), all in Docker. Storage is an in-memory fake inside the test. Never touches a real project.
#
#   agent-job test -- scripts/test-delete-account.sh                 the test
#   ULM_DA_MUTATIONS=1 agent-job test -- scripts/test-delete-account.sh   the planted mistakes (order, id source, password check, ...)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"

NET=ulm-da-net; DB=ulm-da-db; AUTH=ulm-da-auth; REST=ulm-da-rest
AUTH_PORT=${ULM_DA_AUTH_PORT:-54643}; REST_PORT=${ULM_DA_REST_PORT:-54644}
JWT_SECRET="local-only-jwt-secret-for-the-account-test-0123456789"
IMAGE=${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}

cleanup() { docker rm -f "$DB" "$AUTH" "$REST" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; }
trap cleanup EXIT
cleanup
docker network create "$NET" >/dev/null || exit 2
docker run -d --name "$DB" --network "$NET" -e POSTGRES_PASSWORD=local-only "$IMAGE" >/dev/null || exit 2
for _ in $(seq 1 90); do docker exec "$DB" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
sleep 10
admin() { docker exec -i -e PGPASSWORD=local-only "$DB" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
admin < supabase/tests/local-stubs.sql || exit 2
# this image's auth.uid() is an older copy that reads a legacy setting; a real project's reads the verified claims
admin <<'SQL' || exit 2
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
alter role authenticator with password 'local-only';
alter role supabase_auth_admin with password 'local-only';
SQL
for f in supabase/migrations/*.sql; do
  docker exec -i "$DB" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$f" > /dev/null 2>&1 || { echo "the migration did not apply: $f"; exit 2; }
done

docker run -d --name "$AUTH" --network "$NET" -p "127.0.0.1:$AUTH_PORT:9999" \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://127.0.0.1:54321 \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:local-only@$DB:5432/postgres" \
  -e GOTRUE_SITE_URL=http://127.0.0.1:3100 -e GOTRUE_JWT_SECRET="$JWT_SECRET" -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_DISABLE_SIGNUP=false -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_PASSWORD_MIN_LENGTH=8 -e GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 \
  -e GOTRUE_SMTP_HOST=localhost -e GOTRUE_SMTP_PORT=2500 -e GOTRUE_SMTP_ADMIN_EMAIL=local@example.test \
  supabase/gotrue:v2.170.0 >/dev/null || exit 2
docker run -d --name "$REST" --network "$NET" -p "127.0.0.1:$REST_PORT:3000" \
  -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$JWT_SECRET" postgrest/postgrest:v12.2.3 >/dev/null || exit 2
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$AUTH_PORT/health" && curl -s -o /dev/null "http://127.0.0.1:$REST_PORT/" && break; sleep 1; done

export ULM_DA_DB_CONTAINER="$DB" ULM_DA_AUTH_PORT="$AUTH_PORT" ULM_DA_REST_PORT="$REST_PORT" ULM_DA_JWT_SECRET="$JWT_SECRET"
if [ -n "${ULM_DA_MUTATIONS:-}" ]; then
  scripts/delete-account-mutations.sh
  r=$?
else
  npx vitest run --config vitest.delete-account.config.ts --reporter=verbose
  r=$?
  echo "ACCOUNT-TEST-EXIT $r"
fi
exit $r
