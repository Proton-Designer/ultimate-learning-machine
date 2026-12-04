#!/bin/bash
# Planted mistakes for saving practice without internet (who can change rows, sign-in): break ONE rule and confirm a test FAILS (a run that fails without a
# failing test does not count). "unit" plants run the unit tests (no Docker); "stack" plants change the database file of the running stack and run the
# two-person database test, so they run only inside scripts/test-promotions.sh with ULM_PR_OFFLINE_MUTATIONS=1. The clean run must pass first. Files are
# restored from saved copies, also when the run is stopped.
#   agent-job test -- scripts/offline-mutations.sh                               unit plants
#   ULM_PR_OFFLINE_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh      stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/offline components/offline components/shell/__tests__/sign-out-form.test.tsx components/settings/__tests__/delete-account.test.tsx "app/(app)/settings/__tests__/offline-actions.test.ts")
STACK=(integration-promotions/offline-reviews.itest.ts)
FILE=supabase/migrations/20261203001900_offline_reviews.sql
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi
bad=0; n=0
ORIG=$(mktemp); CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap 'restore; rm -f "$ORIG"' EXIT
trap 'exit 130' INT TERM

# the running database made to hold exactly what the file says now (a failed run may have left names changed)
load() {
  {
    echo "drop function if exists public.submit_offline_review_away(uuid, uuid, smallint, integer, timestamptz, jsonb);"
    echo "alter table public.reviews drop column if exists practice_id_away;"
    echo "drop index if exists public.reviews_user_practice_id_key;"
    cat "$FILE"
    echo "notify pgrst, 'reload schema';"
  } | docker exec -i "$ULM_PR_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 >/dev/null 2>&1 || return 1
  sleep 3
}
run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts "${STACK[@]}" --reporter=verbose 2>&1
  else npx vitest run "${UNIT[@]}" --reporter=verbose 2>&1; fi
}
plant() { # name file old new [old2 new2 ...]
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$1,"* ]]; then return; fi
  local name=$1 file=$2; shift 2
  n=$((n + 1))
  cp "$file" "$ORIG" || { echo "PLANT $name: COULD NOT SAVE THE FILE"; exit 2; }
  CUR="$file"
  if ! python3 -I - "$file" "$@" <<'PY'
import sys
p, pairs = sys.argv[1], sys.argv[2:]
s = open(p).read()
for old, new in zip(pairs[::2], pairs[1::2]):
    if s.count(old) < 1:
        sys.exit(1)
    s = s.replace(old, new, 1)
open(p, "w").write(s)
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); restore; return; fi
  if [ "$MODE" = stack ] && ! load; then echo "PLANT $name: THE PLANTED FILE DID NOT APPLY (not counted)"; bad=$((bad + 1)); restore; load; return; fi
  out=$(run_tests); rc=$?
  restore
  if [ "$MODE" = stack ] && ! load; then echo "COULD NOT PUT THE DATABASE BACK"; exit 2; fi
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-170)
  if [ $rc -eq 0 ]; then echo "PLANT $name ($MODE): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $name ($MODE): RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$out" | tail -8; bad=$((bad + 1))
  else echo "PLANT $name ($MODE): caught -> $first"; fi
}

[ "$MODE" = stack ] && { load || { echo "THE FILE DOES NOT APPLY"; exit 2; }; }
out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -30; exit 1; }
echo "clean run ($MODE): passes"

if [ "$MODE" = unit ]; then
  R=lib/offline/ratings.ts
  S=lib/offline/save-ratings.ts
  A="app/(app)/settings/offline-actions.ts"
  W=public/sw.js
  # another person
  plant action_any_owner "$A" 'if (owner !== userId) return' 'if (owner === "") return'
  plant waiting_everyones "$R" 'r && r.owner === userId ? [r] : []' 'r ? [r] : []'
  plant page_shows_everyones "$W" 'r.v===1&&r.owner===owner' 'r.v===1'
  plant tidy_drops_others "$R" '(r.owner !== userId && now - r.at > KEEP_DAYS * 86_400_000)' 'r.owner !== userId'
  plant signin_page_drops_ratings components/offline/offline-guard.tsx 'void removePack();' 'void removePack(); localStorage.clear();'
  plant signout_without_asking components/shell/sign-out-form.tsx 'if (waiting > 0 && !agreed.current)' 'if (waiting < 0)'
  plant signout_keeps_ratings components/shell/sign-out-form.tsx 'if (userId) forgetRatings(userId);' ''
  plant deletion_keeps_ratings components/settings/delete-account.tsx 'if (userId && isRedirectError(e)) forgetRatings(userId);' ''
  # once only
  plant not_asked_if_saved "$S" 'if ((saved.data ?? []).length > 0) return "already";' ''
  plant answered_stays "$R" 's.removeItem(RATING_PREFIX + id);' ''
  plant page_second_rating "$W" 'if(!all.some(function(r){return r.card===k.id}))' 'if(true)'
  plant page_same_id "$W" 'var id=newId();' 'var id=k.id;'
  # time bounds
  plant future_taken "$S" 'if (sent.ago < -CLOCK_SLACK_SECONDS) return "bad_time";' '' 'Math.max(0, sent.ago)' 'sent.ago'
  plant small_step_into_future "$S" 'Math.max(0, sent.ago)' 'sent.ago'
  plant too_old_taken "$S" 'if (sent.ago > KEEP_DAYS * 86_400) return "too_old";' ''
  plant before_download_taken "$S" 'return "bad_time";
  return at;' 'return at;
  return at;'
  plant newer_review_written_over "$S" 'Date.parse(current.lastReviewAt) >= at.getTime()' 'false'
  plant practised_now "$S" 'p_reviewed_at: at.toISOString(),' 'p_reviewed_at: now.toISOString(),'
  plant next_date_from_now "$S" 'computeNextState(scheduler, toFsrsCard(current, at), rating, at)' 'computeNextState(scheduler, toFsrsCard(current, now), rating, now)'
  plant sends_clock_time lib/offline/ratings.ts 'ago: Math.round((now - r.at) / 1000)' 'ago: 0'
else
  plant db_future_taken "$FILE" 'p_reviewed_at > now() or ' ''
  plant db_old_taken "$FILE" " or p_reviewed_at < now() - interval '31 days'" ''
  plant db_newer_review_written_over "$FILE" 'prev.last_review_at >= p_reviewed_at' 'false'
  plant db_equal_time_written_over "$FILE" 'prev.last_review_at >= p_reviewed_at' 'prev.last_review_at > p_reviewed_at'
  plant db_not_unique "$FILE" 'create unique index if not exists' 'create index if not exists'
  plant db_no_second_look "$FILE" '  -- and again now that nobody else can be saving a review of this card: the other tab may just have saved this very rating
  if exists (select 1 from public.reviews where user_id = caller and practice_id = p_practice_id) then' '  if false then' 'exception when unique_violation then
    return '"'"'already'"'"';' 'exception when division_by_zero then
    return '"'"'already'"'"';'
  plant db_connector_allowed "$FILE" "raise exception 'submit_offline_review: not for connector sessions' using errcode = '42501';" 'null;'
  # with the owner's rights AND neither read filtered by the caller; each filter alone still stops it through the other
  plant db_anyones_card "$FILE" 'language plpgsql security invoker' 'language plpgsql security definer' 'where card_id = p_card_id and user_id = caller for update' 'where card_id = p_card_id for update' 'from public.cards where id = p_card_id and user_id = caller;' 'from public.cards where id = p_card_id;'
  plant db_paused_counted "$FILE" "return 'paused';" 'null;'
  plant db_binned_counted "$FILE" 'if public.book_is_deleted(prev.book_id) then' 'if false then'
  plant db_reps_free "$FILE" 'if new_reps is null or new_reps <> prev.reps + 1 then' 'if new_reps is null then'
  plant db_due_before_practice "$FILE" 'new_due_at <= p_reviewed_at' 'false'
  plant db_review_dated_now "$FILE" 'new_state, new_learning_steps, retention, p_reviewed_at, p_practice_id' 'new_state, new_learning_steps, retention, now(), p_practice_id'
  plant db_card_dated_now "$FILE" 'last_review_at = p_reviewed_at,' 'last_review_at = now(),'
fi
echo "OFFLINE-MUTATIONS ($MODE): $n planted, $bad not caught or not counted"
[ "$bad" -eq 0 ]
