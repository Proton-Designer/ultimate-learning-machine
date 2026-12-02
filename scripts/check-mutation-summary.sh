#!/usr/bin/env bash
# Judges the result lines of a planted-mistake run. Usage: check-mutation-summary.sh <names-file> <summary-file>
# Exits 0 only when: no line says NOT CAUGHT / PATTERN NOT FOUND / UNEXPECTED SETUP ERROR / SETUP FAILED /
# EXPECTED SETUP REFUSAL MISSING, every listed mistake has EXACTLY ONE result line, and there are no other result lines.
names="$1"; summary="$2"; fail=0
if grep -E "NOT CAUGHT|PATTERN NOT FOUND|UNEXPECTED SETUP ERROR|SETUP FAILED|EXPECTED SETUP REFUSAL MISSING" "$summary"; then fail=1; fi
listed=0
while read -r n; do
  [ -n "$n" ] || continue
  listed=$((listed + 1))
  c=$(awk -v p="MUTATION $n: " 'index($0, p) == 1 { c++ } END { print c + 0 }' "$summary")
  if [ "$c" != 1 ]; then echo "RESULT COUNT: $n has $c result lines (expected exactly 1)"; fail=1; fi
done < "$names"
results=$(grep -c '^MUTATION ' "$summary" || true)
if [ "$results" != "$listed" ]; then echo "RESULT COUNT: $results result lines for $listed listed mistakes"; fail=1; fi
[ "$fail" -eq 0 ] && echo "RESULTS OK: $listed listed, $results results, each name exactly once"
exit "$fail"
