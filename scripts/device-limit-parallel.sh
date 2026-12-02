#!/bin/bash
# TWO saves of the same person's 10th device at the same moment: with 9 devices already stored, exactly one may be accepted and the other
# refused (the trigger takes a lock per person and counts again). Sequential tests cannot show that. Repeated over several rounds because
# a race is not certain every time. Also: 12 saves at once from a person with no device give exactly 10.
# Usage: scripts/device-limit-parallel.sh <container running the schema + the third migration>. Creates its own person and removes it.
set -uo pipefail
NAME="${1:?container name}"
U="eeeeeeee-0000-0000-0000-00000000000e"
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
psql_() { docker exec -i "$NAME" psql -U postgres -X -At -v ON_ERROR_STOP=1 "$@"; }
psql_ -c "insert into auth.users (id, aud, role, email) values ('$U', 'authenticated', 'authenticated', 'devices@test.invalid')" >/dev/null || { echo "ERROR: could not create the test person"; exit 2; }
save() { # <endpoint> <outfile>: one save as the signed-in person (row security applies), its own database session
  docker exec -i "$NAME" psql -U postgres -X -At -v ON_ERROR_STOP=0 -c "begin; set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', true), set_config('request.jwt.claim.sub', '$U', true); insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('$1', 'p', 'k'); commit;" > "$2" 2>&1
}
fail=0
for round in 1 2 3 4 5; do
  psql_ -c "delete from public.push_subscriptions where user_id = '$U'" >/dev/null
  psql_ -c "insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) select '$U', 'https://push.example.net/par-' || g, 'p', 'k' from generate_series(1, 9) g" >/dev/null
  rm -f "$W"/*.out
  save "https://push.example.net/race-a-$round" "$W/a.out" & save "https://push.example.net/race-b-$round" "$W/b.out" &
  wait
  n=$(psql_ -c "select count(*) from public.push_subscriptions where user_id = '$U'")
  ok=$(grep -l 'INSERT 0 1' "$W"/a.out "$W"/b.out 2>/dev/null | wc -l | tr -d ' ')
  refused=$(grep -c '53400\|at most 10 notification devices' "$W"/a.out "$W"/b.out 2>/dev/null | awk -F: '{s+=$2} END {print s+0}')
  if [ "$n" -ne 10 ] || [ "$refused" -lt 1 ]; then echo "ERROR: round $round: two saves of the 10th device at once left $n devices ($refused refused); wanted exactly 10 and one refusal"; fail=1; fi
done
psql_ -c "delete from public.push_subscriptions where user_id = '$U'" >/dev/null
for i in $(seq 1 12); do save "https://push.example.net/many-$i" "$W/m$i.out" & done
wait
n=$(psql_ -c "select count(*) from public.push_subscriptions where user_id = '$U'")
if [ "$n" -ne 10 ]; then echo "ERROR: 12 saves at once from a person with no device left $n devices (wanted exactly 10)"; fail=1; fi
psql_ -c "delete from auth.users where id = '$U'" >/dev/null
[ "$fail" -eq 0 ] || exit 1
echo "PARALLEL DEVICE SAVES: never more than 10 (5 rounds of two at once, and 12 at once)"
