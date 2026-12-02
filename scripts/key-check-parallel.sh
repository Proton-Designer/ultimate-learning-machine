#!/bin/bash
# 20 simultaneous callers for ONE person against consume_key_check(): exactly 10 may be allowed and 10 refused. The function takes a
# lock per person so two clicks at the same moment cannot both count 9 and both slip in. Sequential tests cannot show that.
# Usage: scripts/key-check-parallel.sh <container running the schema + second migration>. Creates its own person and removes it.
set -uo pipefail
NAME="${1:?container name}"
U="dddddddd-0000-0000-0000-00000000000d"
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
psql_() { docker exec -i "$NAME" psql -U postgres -X -At -v ON_ERROR_STOP=1 "$@"; }
psql_ -c "insert into auth.users (id, aud, role, email) values ('$U', 'authenticated', 'authenticated', 'parallel@test.invalid')" >/dev/null || { echo "ERROR: could not create the test person"; exit 2; }
for i in $(seq 1 20); do
  ( psql_ -c "begin; set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$U', true); select 'RESULT ' || (public.consume_key_check()->>'allowed'); commit;" > "$W/$i.out" 2>&1 ) &
done
wait
allowed=$(cat "$W"/*.out | grep -c '^RESULT true$'); refused=$(cat "$W"/*.out | grep -c '^RESULT false$')
psql_ -c "delete from auth.users where id = '$U'" >/dev/null
if [ "$allowed" -ne 10 ] || [ "$refused" -ne 10 ]; then
  echo "ERROR: 20 simultaneous checks of one person: $allowed allowed and $refused refused (wanted exactly 10 and 10)"; exit 1
fi
echo "PARALLEL KEY CHECKS: exactly 10 of 20 allowed"
