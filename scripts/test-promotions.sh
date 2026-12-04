#!/bin/bash
# "Try a lesson" on a throwaway local stack (Docker): Postgres from the Supabase image with BOTH migrations + PostgREST, then the real
# write and read code run as TWO different people (integration-promotions/promotions.itest.ts). Own container names and port.
#   agent-job test -- scripts/test-promotions.sh      (ULM_PR_SUFFIX=-x gives other container names)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
SFX=${ULM_PR_SUFFIX:-}; NET=ulm-pr-net$SFX; DB=ulm-pr-db$SFX; REST=ulm-pr-rest$SFX; PORT=${ULM_PR_REST_PORT:-54674}
SECRET="local-only-jwt-secret-for-the-promotions-test-0123456789"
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
export ULM_PR_DB_CONTAINER="$DB" ULM_PR_REST_PORT="$PORT" ULM_PR_JWT_SECRET="$SECRET"
if [ -n "${ULM_PR_OFFLINE_MUTATIONS:-}" ]; then
  scripts/offline-mutations.sh
  r=$?
elif [ -n "${ULM_PR_QUEUE_MUTATIONS:-}" ]; then
  scripts/queue-mutations.sh
  r=$?
elif [ -n "${ULM_PR_FOUNDATIONS_MUTATIONS:-}" ]; then
  scripts/foundations-mutations.sh
  r=$?
elif [ -n "${ULM_PR_GROUPS_MUTATIONS:-}" ]; then
  python3 scripts/groups-mutations.py
  r=$?
elif [ -n "${ULM_PR_RANKING_MUTATIONS:-}" ]; then
  scripts/ranking-mutations.sh
  r=$?
elif [ -n "${ULM_PR_RECALL_MUTATIONS:-}" ]; then
  scripts/recall-mutations.sh
  r=$?
elif [ -n "${ULM_PR_PODCAST_MUTATIONS:-}" ]; then
  scripts/podcast-mutations.sh
  r=$?
elif [ -n "${ULM_PR_WEAK_MUTATIONS:-}" ]; then
  scripts/weak-spots-mutations.sh
  r=$?
elif [ -n "${ULM_PR_WEIGHTS_MUTATIONS:-}" ]; then
  scripts/review-weights-mutations.sh
  r=$?
elif [ -n "${ULM_PR_TEST_MUTATIONS:-}" ]; then
  scripts/book-test-mutations.sh
  r=$?
elif [ -n "${ULM_PR_SKILL_MUTATIONS:-}" ]; then
  scripts/skill-mutations.sh
  r=$?
elif [ -n "${ULM_PR_ANGLE_MUTATIONS:-}" ]; then
  scripts/angles-mutations.sh
  r=$?
elif [ -n "${ULM_PR_STORY_MUTATIONS:-}" ]; then
  scripts/story-mutations.sh
  r=$?
elif [ -n "${ULM_PR_OWN_MUTATIONS:-}" ]; then
  scripts/own-context-mutations.sh
  r=$?
elif [ -n "${ULM_PR_CONCEPT_MUTATIONS:-}" ]; then
  scripts/concept-mutations.sh
  r=$?
elif [ -n "${ULM_PR_FEED_MUTATIONS:-}" ]; then
  scripts/feed-mutations.sh
  r=$?
elif [ -n "${ULM_PR_MUTATIONS:-}" ]; then
  scripts/promotions-mutations.sh
  r=$?
else
  npx vitest run --config vitest.promotions.config.ts --reporter=verbose
  r=$?
  echo "PROMOTIONS-TEST-EXIT $r"
fi
exit $r
