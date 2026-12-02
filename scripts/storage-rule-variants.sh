#!/usr/bin/env bash
# Local test helper (used by test-schema.sh and test-schema-mutations.sh). Usage:
#   storage-rule-variants.sh <container> <migration.sql>
# For five storage rules that already exist and differ from ours in exactly ONE way (command, permissive/restrictive,
# roles, USING, WITH CHECK), applies the migration (without stopping at the first error, like an SQL editor) and
# checks that it STOPS with the exact message naming that rule and applies nothing. Prints one line per case and
# exits with the number of cases that were not refused as they should be.
set -u
NAME="$1"; MIG="$2"
SAME="bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text"
admin() { docker exec -i -e PGPASSWORD=test-only "$NAME" psql -h localhost -U supabase_admin -d postgres -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }
CASES=(
 "using|books_own_folder_select|create policy \"books_own_folder_select\" on storage.objects for select to authenticated using (true)"
 "with check|books_own_folder_insert|create policy \"books_own_folder_insert\" on storage.objects for insert to authenticated with check (true)"
 "roles|books_own_folder_delete|create policy \"books_own_folder_delete\" on storage.objects for delete to public using ($SAME)"
 "command|books_own_folder_update|create policy \"books_own_folder_update\" on storage.objects for all to authenticated using ($SAME) with check ($SAME)"
 "restrictive|books_own_folder_select|create policy \"books_own_folder_select\" on storage.objects as restrictive for select to authenticated using ($SAME)"
)
bad=0
for c in "${CASES[@]}"; do
  what="${c%%|*}"; rest="${c#*|}"; rule="${rest%%|*}"; sql="${rest#*|}"
  echo "$sql;" | admin >/dev/null
  out=$(docker exec -i "$NAME" psql -U postgres -X -q < "$MIG" 2>&1)
  tables=$(echo "select count(*) from pg_tables where schemaname = 'public'" | admin)
  rules=$(echo "select count(*) from pg_policies where schemaname = 'storage' and policyname like 'books_own_folder_%'" | admin)
  bucket=$(echo "select count(*) from storage.buckets where id = 'books'" | admin)
  if echo "$out" | grep -q "storage rule \"$rule\" already exists and differs from the ULM one" && [ "$tables" = 0 ] && [ "$rules" = 1 ] && [ "$bucket" = 0 ]; then
    echo "  refused ($what differs): rule $rule, nothing applied"
  else
    echo "  NOT REFUSED ($what differs): rule $rule; public tables=$tables, books rules=$rules, books bucket=$bucket"; bad=$((bad + 1))
  fi
  echo "drop policy if exists \"$rule\" on storage.objects;" | admin >/dev/null
done
exit "$bad"
