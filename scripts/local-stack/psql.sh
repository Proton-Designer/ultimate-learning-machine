#!/bin/bash
# Runs SQL in the local stack's database as the owner (for seeding or looking, e.g. last week's reviews for the recap card).
#   scripts/local-stack/psql.sh -c "select email from auth.users"
#   scripts/local-stack/psql.sh < some.sql
# Only talks to the container this stack started (ulm-ls-db<suffix>).
exec docker exec -i "ulm-ls-db${ULM_LS_SUFFIX:-}" psql -U postgres -X "$@"
