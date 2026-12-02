#!/usr/bin/env bash
# Applies the ULM schema to a brand-new, empty, throwaway local Postgres (Docker) and runs
# the schema tests, including the two-user isolation checks.
# Never connects to a real project. Needs Docker. Run it through agent-job:
#   agent-job test -- scripts/test-schema.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

IMAGE="${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}"
NAME="ulm-schema-test-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
for _ in $(seq 1 90); do
  docker exec "$NAME" pg_isready -U postgres -q 2>/dev/null && break
  sleep 2
done
sleep 8 # the image restarts once while it initialises

echo "== stand-in storage schema (local only)"
docker exec -i -e PGPASSWORD=test-only "$NAME" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 \
  < supabase/tests/local-stubs.sql

echo "== apply migrations to the empty database"
for f in supabase/migrations/*.sql; do
  echo "   $f"
  out=$(docker exec -i "$NAME" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$f" 2>&1) || { echo "$out"; echo "FAILED: $f"; exit 1; }
  echo "$out" | grep -v '^NOTICE' || true
done

echo "== run tests"
docker exec -i "$NAME" psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/tests/ulm_schema.test.sql
echo "== every function was executed (separate session so call counts are flushed)"
sleep 2
docker exec -i "$NAME" psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/tests/function_coverage.test.sql
echo "SCHEMA TESTS PASSED"
