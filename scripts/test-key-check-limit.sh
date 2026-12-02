#!/usr/bin/env bash
# Applies supabase/migrations/20261202000100_key_check_limit.sql to a brand-new, throwaway local Postgres (Docker)
# and runs supabase/tests/key_check_limit.test.sql. Never connects to a real project. Needs Docker. Run through agent-job:
#   agent-job test -- scripts/test-key-check-limit.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
IMAGE="${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}"
NAME="ulm-keycheck-test-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test-only "$IMAGE" >/dev/null
for _ in $(seq 1 90); do docker exec "$NAME" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
sleep 8 # the image restarts once while it initialises
echo "== apply the migration"
docker exec -i "$NAME" psql -U postgres -X -q -v ON_ERROR_STOP=1 < supabase/migrations/20261202000100_key_check_limit.sql
echo "== run the tests"
docker exec -i "$NAME" psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/tests/key_check_limit.test.sql
