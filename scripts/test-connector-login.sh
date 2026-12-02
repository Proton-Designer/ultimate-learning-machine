#!/bin/bash
# The AI connector's sign-in part on a throwaway local stack (Docker): Postgres from the Supabase image with BOTH migrations + PostgREST,
# then the real connector code (codes, tokens, refresh chain, failed-try limit, the minted session) runs as TWO different people
# (integration-connector/connector.itest.ts). Own container names and port. Never touches a real project.
#   agent-job test -- scripts/test-connector-login.sh
#   (ULM_CN_SUFFIX=-x gives other container names)
#   ULM_CN_MUTATIONS=1 agent-job test -- scripts/test-connector-login.sh     the planted mistakes (scripts/connector-mutations.sh)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
SFX=${ULM_CN_SUFFIX:-}; NET=ulm-cn-net$SFX; DB=ulm-cn-db$SFX; REST=ulm-cn-rest$SFX; PORT=${ULM_CN_REST_PORT:-54684}
SECRET="local-only-jwt-secret-for-the-connector-test-0123456789"
cleanup() { docker rm -f "$DB" "$REST" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; }
trap cleanup EXIT; cleanup
docker network create "$NET" >/dev/null || exit 2
docker run -d --name "$DB" --network "$NET" -e POSTGRES_PASSWORD=local-only "${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}" >/dev/null || exit 2
for _ in $(seq 1 90); do docker exec "$DB" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done; sleep 10
admin() { docker exec -i -e PGPASSWORD=local-only "$DB" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
pg() { docker exec -i "$DB" psql -U postgres -X -At -v ON_ERROR_STOP=1 "$@"; }
admin < supabase/tests/local-stubs.sql || exit 2
admin <<'SQL' || exit 2
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
alter role authenticator with password 'local-only';
SQL
for f in supabase/migrations/*.sql; do pg -q < "$f" >/dev/null 2>&1 || { echo "ERROR: migration did not apply: $f"; exit 2; }; done
docker run -d --name "$REST" --network "$NET" -p "127.0.0.1:$PORT:3000" -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:v12.2.3 >/dev/null || exit 2
for _ in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
export ULM_CN_DB_CONTAINER="$DB" ULM_CN_REST_PORT="$PORT" ULM_CN_JWT_SECRET="$SECRET"
if [ -n "${ULM_CN_MUTATIONS:-}" ]; then
  scripts/connector-mutations.sh
  r=$?
else
  npx vitest run --config vitest.connector.config.ts --reporter=verbose
  r=$?
  echo "CONNECTOR-TEST-EXIT $r"
fi
exit $r
