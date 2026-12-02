#!/bin/bash
# The notification flows on a throwaway local stack (Docker): Postgres from the Supabase image with ALL THREE migrations + PostgREST, then the
# real app code (save, remove, sign-out, the claim rows, the daily send in each person's own time zone) runs as DIFFERENT people
# (integration-notifications/notifications.itest.ts). The push sender is a fake that only records: no real push service, no real keys.
# Own container names (a suffix lets two copies run side by side) and own port.
#   agent-job test -- scripts/test-notifications.sh
#   ULM_NT_SUFFIX=-x ULM_NT_REST_PORT=54999 agent-job test -- scripts/test-notifications.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
SUF=${ULM_NT_SUFFIX:-}
NET=ulm-nt-net$SUF; DB=ulm-nt-db$SUF; REST=ulm-nt-rest$SUF; PORT=${ULM_NT_REST_PORT:-54684}
SECRET="local-only-jwt-secret-for-the-notifications-test-0123456789"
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
# ULM_NT_MIGRATIONS lets a planted-mistake run swap in a changed copy of the third file (see below); by default every file in order
for f in ${ULM_NT_MIGRATIONS:-supabase/migrations/*.sql}; do pg -q < "$f" >/dev/null 2>&1 || { echo "ERROR: migration did not apply: $f"; exit 2; }; done
docker run -d --name "$REST" --network "$NET" -p "127.0.0.1:$PORT:3000" -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:v12.2.3 >/dev/null || exit 2
for _ in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
export ULM_NT_DB_CONTAINER="$DB" ULM_NT_REST_PORT="$PORT" ULM_NT_JWT_SECRET="$SECRET"
npx vitest run --config vitest.notifications.config.ts --reporter=verbose
r=$?
echo "NOTIFICATIONS-TEST-EXIT $r"
exit $r
