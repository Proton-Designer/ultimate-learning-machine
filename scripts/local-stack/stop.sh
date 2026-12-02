#!/bin/bash
# Stops and removes ONLY what scripts/local-stack/start.sh started: the app, the gateway (by the process ids it wrote down) and the three
# containers and the network with this suffix's names. Nothing else is touched. Safe to run twice.
#   scripts/local-stack/stop.sh            (ULM_LS_SUFFIX=-x scripts/local-stack/stop.sh for a second stack)
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2
SUF=${ULM_LS_SUFFIX:-}
STATE=${ULM_LS_STATE_DIR:-.local-stack$SUF}
for name in app gateway; do
  pidfile="$STATE/$name.pid"
  if [ -f "$pidfile" ]; then
    pid=$(cat "$pidfile")
    # the app was started in its own process group: stop the whole group (next dev has child processes)
    kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null
    echo "stopped $name ($pid)"
    rm -f "$pidfile"
  fi
done
docker rm -f "ulm-ls-db$SUF" "ulm-ls-auth$SUF" "ulm-ls-rest$SUF" >/dev/null 2>&1 && echo "removed containers ulm-ls-{db,auth,rest}$SUF"
docker network rm "ulm-ls-net$SUF" >/dev/null 2>&1 && echo "removed network ulm-ls-net$SUF"
rm -f "$STATE/ports.env" "$STATE/env"
echo "stopped. (The state folder $STATE with logs and people.json is kept; delete it by hand if you like.)"
