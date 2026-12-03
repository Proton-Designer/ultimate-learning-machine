#!/bin/bash
# Planted mistakes for "a request that was never sent is not blamed on the provider": break ONE rule (the file is restored from a saved copy after each
# run) and confirm a test FAILS. The clean run must pass first. Every plant must be found exactly once. No Docker, no real AI.
#   agent-job test -- scripts/not-sent-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/ai/__tests__/not-sent.test.ts lib/self-mastery/two-authors lib/self-mastery/stories lib/self-mastery/podcast lib/self-mastery/own-context lib/self-mastery/recall lib/self-mastery/concepts lib/self-mastery/__tests__/scenarios.test.ts lib/self-mastery/__tests__/teach-back.test.ts components/self-mastery/__tests__/scenario-writer.test.tsx components/self-mastery/__tests__/teach-back-panel.test.tsx)
bad=0; n=0
ORIG=$(mktemp); PLANTED=$(mktemp)
CUR=""
# a restore that fails (a full disk, say) must never pass quietly: the planted mistake is still in the file. The saved copy is then kept and named.
restore() {
  [ -z "$CUR" ] && return 0
  if ! cp "$ORIG" "$CUR" || ! cmp -s "$ORIG" "$CUR"; then echo "COULD NOT RESTORE $CUR: A PLANTED MISTAKE IS STILL IN IT. Saved copy: $ORIG"; trap - EXIT; exit 1; fi
  CUR=""
}
trap 'restore; rm -f "$ORIG" "$PLANTED"' EXIT
trap 'exit 130' INT TERM

run_tests() { npx vitest run --reporter=verbose "${UNIT[@]}" 2>&1; }
change() { # from-file to-file old new
  python3 - "$@" <<'PY'
import sys
src, dst, old, new = sys.argv[1:5]
s = open(src).read()
if s.count(old) != 1:
    sys.exit(1)
open(dst, "w").write(s.replace(old, new, 1))
PY
}
# a run that fails without a failing test (a file that no longer loads, say) proves nothing
verdict() { # name rc output
  local first
  first=$(echo "$3" | grep -m1 -E '×' | cut -c1-170)
  if [ "$2" -eq 0 ]; then echo "PLANT $1: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1: RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$3" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1: caught -> $first"; fi
}
wanted() { [ -z "${ONLY:-}" ] || [[ ",$ONLY," == *",$1,"* ]]; }
one() { # name file old new
  wanted "$1" || return 0
  n=$((n + 1))
  cp "$2" "$ORIG" && cmp -s "$2" "$ORIG" || { echo "PLANT $1: COULD NOT SAVE A COPY OF $2; nothing planted"; exit 1; }
  CUR="$2"
  if ! change "$ORIG" "$2" "$3" "$4"; then echo "PLANT $1: PATTERN NOT FOUND (or found more than once)"; bad=$((bad + 1)); restore; return; fi
  out=$(run_tests); rc=$?; restore
  verdict "$1" $rc "$out"
}
plant() { one "$@"; return 0; }

H=lib/ai/not-sent.ts
SM=lib/self-mastery

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -25; exit 1; }
echo "clean run: passes"

plant a_failed_request_called_unsent "$H" ' && reply.attempts === undefined' ''
plant missing_key_called_unsent "$H" ' && !reply.noKey' ''
plant budget_called_unsent "$H" ' && !reply.monthlyCapBlocked' ''
plant two_authors_blames_provider "$SM/two-authors/ask.ts" 'if (notSent(reply)) return' 'if (false) return'
plant stories_blame_provider "$SM/stories/story.ts" 'if (notSent(reply)) return' 'if (false) return'
plant podcast_blames_provider "$SM/podcast/make.ts" 'if (notSent(reply)) return' 'if (false) return'
plant examples_blame_provider "$SM/own-context/example.ts" 'if (notSent(reply)) return' 'if (false) return'
plant recall_blames_provider "$SM/recall/suggest.ts" 'if (notSent(reply)) return' 'if (false) return'
plant matching_blames_provider "$SM/concepts/run-matching.ts" 'if (notSent(reply)) return' 'if (false) return'
plant scenarios_blame_provider "$SM/scenarios.ts" 'notSent(reply) ? "not_sent" : "unavailable"' '"unavailable"'
plant scenarios_unsent_unsaid components/self-mastery/scenario-writer.tsx 'if (run.stopped === "not_sent") return' 'if (false) return'
plant teach_back_unsent_called_no_key "$SM/teach-back.ts" 'if (result.noKey) return' 'if (result.attempts === undefined) return'
plant teach_back_unsent_called_unavailable "$SM/teach-back.ts" '    if (notSent(result)) return { status: "not_sent" };
' ''
plant teach_back_unsent_unsaid components/self-mastery/teach-back-panel.tsx '  not_sent: `${NOT_SENT} Your explanation is still here: try again.`,
' ''
echo "plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
