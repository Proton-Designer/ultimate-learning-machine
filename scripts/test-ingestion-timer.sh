#!/bin/bash
# Upload + timer, together, on a LOCAL throwaway database (Postgres from the Supabase image + PostgREST, both in Docker).
# Needs Docker. Never touches a real project: the app code runs in this process against fakes for Storage and for AI.
#
#   agent-job test -- scripts/test-ingestion-timer.sh [path of one integration test, to run only that one]
#
# The test files run: the reader (two people, newest position wins, row security), the upload + timer test, the stuck-book cleanup and
# stored-text (half characters and NULs in what files, AI and people write).
#   ULM_IT_MUTATIONS=1 agent-job test -- scripts/test-ingestion-timer.sh     the planted mistakes of stored-text (scripts/stored-text-mutations.sh)
# What the second proves: a person uploads a file (the real upload actions), the database timer's own SQL calls the real processing route
# over the network (pg_net), the job moves from stage to stage, a job that keeps failing stops after its attempts, and two calls at
# once do not run the same step twice.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"

SUF=${ULM_IT_SUFFIX:-}   # a different suffix (and ports) lets two copies of this script run side by side
NET=ulm-it-net$SUF
DB=ulm-it-db$SUF
REST=ulm-it-rest$SUF
DB_PORT=${ULM_IT_DB_PORT:-54532}
REST_PORT=${ULM_IT_REST_PORT:-54592}
JWT_SECRET="local-only-jwt-secret-for-the-timer-test-0123456789"
MIGRATION=${ULM_IT_MIGRATION:-supabase/migrations/20261202000000_ulm_schema.sql}

cleanup() { docker rm -f "$DB" "$REST" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; }
trap cleanup EXIT
cleanup

docker network create "$NET" >/dev/null || exit 2
docker run -d --name "$DB" --network "$NET" -p "127.0.0.1:$DB_PORT:5432" --add-host host.docker.internal:host-gateway \
  -e POSTGRES_PASSWORD=local-only supabase/postgres:17.6.1.066 >/dev/null || exit 2
for _ in $(seq 1 90); do docker exec "$DB" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
sleep 10
admin() { docker exec -i -e PGPASSWORD=local-only "$DB" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }

admin < supabase/tests/local-stubs.sql || exit 2
# This image's auth.uid() is an older copy that reads a legacy setting; a real project's reads the verified claims. Use the real one.
admin <<'SQL' || exit 2
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
alter role authenticator with password 'local-only';
SQL
docker exec -i "$DB" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$MIGRATION" > /dev/null 2>&1 || { echo "the migration did not apply"; exit 2; }

docker run -d --name "$REST" --network "$NET" -p "127.0.0.1:$REST_PORT:3000" \
  -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$JWT_SECRET" postgrest/postgrest:v12.2.3 >/dev/null || exit 2
for _ in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$REST_PORT/" && break; sleep 1; done

export ULM_IT_DB_CONTAINER="$DB" ULM_IT_REST_PORT="$REST_PORT" ULM_IT_JWT_SECRET="$JWT_SECRET"
if [ -n "${ULM_IT_MUTATIONS:-}" ]; then
  scripts/stored-text-mutations.sh
  r=$?
else
  npx vitest run --config vitest.integration.config.ts --reporter=verbose "$@"
  r=$?
  echo "TIMER-TEST-EXIT $r"
fi
exit $r
