#!/bin/bash
# Stops and removes ONLY what scripts/local-stack/start.sh started: the app, the gateway (by the process ids it wrote down) and the three
# containers and the network with this suffix's names. Nothing else is touched. Safe to run twice.
#   scripts/local-stack/stop.sh            (ULM_LS_SUFFIX=-x scripts/local-stack/stop.sh for a second stack)
# A saved process id can be old and reused by an unrelated program, so before stopping anything the process's own command line must be
# the one start.sh started (next dev with this stack's port, or this stack's gateway.mjs); otherwise it is left alone and said so.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 2
SUF=${ULM_LS_SUFFIX:-}
STATE=${ULM_LS_STATE_DIR:-.local-stack$SUF}
APP_PORT=${ULM_LS_APP_PORT:-3101}
is_ours() { # name pid -> 0 when the command line of that pid is what start.sh started
  local cmd
  cmd=$(ps -o command= -p "$2" 2>/dev/null) || return 1
  case "$1" in
    app) [[ "$cmd" == *next*" dev "*"-p $APP_PORT "* ]] ;;
    gateway) [[ "$cmd" == *"scripts/local-stack/gateway.mjs"* ]] ;;
  esac
}
for name in app gateway; do
  pidfile="$STATE/$name.pid"
  if [ -f "$pidfile" ]; then
    pid=$(cat "$pidfile")
    if [[ "$pid" =~ ^[0-9]+$ ]] && is_ours "$name" "$pid"; then
      # the app was started in its own process group: stop the whole group (next dev has child processes), but only when that process leads it
      if [ "$name" = app ] && [ "$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')" = "$pid" ]; then kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null; else kill "$pid" 2>/dev/null; fi
      echo "stopped $name ($pid)"
    elif [[ "$pid" =~ ^[0-9]+$ ]] && ps -p "$pid" >/dev/null 2>&1; then
      echo "NOT stopping $name: process $pid is not the one start.sh started (its command line does not match); the saved number is old. Left alone."
    else
      echo "$name was already gone ($pid)"
    fi
    rm -f "$pidfile"
  fi
done
docker rm -f "ulm-ls-db$SUF" "ulm-ls-auth$SUF" "ulm-ls-rest$SUF" >/dev/null 2>&1 && echo "removed containers ulm-ls-{db,auth,rest}$SUF"
docker network rm "ulm-ls-net$SUF" >/dev/null 2>&1 && echo "removed network ulm-ls-net$SUF"
rm -f "$STATE/ports.env" "$STATE/env"
echo "stopped. (The state folder $STATE with logs and people.json is kept; delete it by hand if you like.)"
