#!/bin/bash
# Proves that the database tests really run one file at a time even when the environment says "use 4 workers" (the job queue sets
# VITEST_MAX_WORKERS for every job, and Vitest lets that win over `fileParallelism: false`). Three tiny probe test files each take 1.5 seconds and
# write their start and end times; with the repo's own helper (vitest.serial-db.ts) no probe may start before the one before it has ended.
# A negative control (the old setting without the helper) must still OVERLAP: if it does not, this check can prove nothing on this Vitest and fails.
#   agent-job test -- scripts/check-serial-db-tests.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
ROOT=$PWD
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/probe"
for n in 1 2 3; do
  cat > "$WORK/probe/p$n.test.ts" <<PROBE
import { it } from "vitest";
import { appendFileSync } from "node:fs";
it("probe $n", async () => {
  const log = process.env.PROBE_LOG as string;
  appendFileSync(log, \`start p$n \${Date.now()}\n\`);
  await new Promise((r) => setTimeout(r, 1500));
  appendFileSync(log, \`end p$n \${Date.now()}\n\`);
});
PROBE
done
cat > "$WORK/with-helper.config.mts" <<CFG
import { serialDatabaseTests } from "$ROOT/vitest.serial-db";
export default { test: { include: ["probe/*.test.ts"], ...serialDatabaseTests() } };
CFG
cat > "$WORK/old-setting.config.mts" <<CFG
export default { test: { include: ["probe/*.test.ts"], fileParallelism: false } };
CFG

overlaps() { # log file -> prints "overlap" or "serial"
  python3 - "$1" <<'PY'
import sys
ev = [l.split() for l in open(sys.argv[1]) if l.strip()]
ev.sort(key=lambda e: (int(e[2]), 0 if e[0] == "end" else 1))
open_ = 0
for kind, _, _t in ev:
    if kind == "start":
        open_ += 1
        if open_ > 1:
            print("overlap"); sys.exit(0)
    else:
        open_ -= 1
print("serial")
PY
}
run() { # config -> log
  : > "$2"
  PROBE_LOG="$2" VITEST_MAX_WORKERS=4 "$ROOT/node_modules/.bin/vitest" run --root "$WORK" --config "$WORK/$1" > "$2.out" 2>&1 || { echo "FAIL: vitest itself failed for $1"; tail -20 "$2.out"; exit 1; }
}
run with-helper.config.mts "$WORK/log-helper.txt"
run old-setting.config.mts "$WORK/log-old.txt"
a=$(overlaps "$WORK/log-helper.txt"); b=$(overlaps "$WORK/log-old.txt")
echo "with the helper (VITEST_MAX_WORKERS=4): $a"
echo "old setting only (negative control):    $b"
[ "$b" = overlap ] || { echo "FAIL: the negative control did not overlap, so this check cannot tell the two apart on this Vitest"; exit 1; }
[ "$a" = serial ] || { echo "FAIL: the database tests would run in parallel when VITEST_MAX_WORKERS=4 is set"; exit 1; }
echo "OK: one file at a time"
