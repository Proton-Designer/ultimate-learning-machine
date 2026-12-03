#!/bin/bash
# Planted mistakes for free recall (card F11): break ONE rule (the file is restored from a saved copy after each run) and confirm a test FAILS. "unit"
# plants run the unit and screen tests (no Docker); "stack" plants run the database test and need the stack, so they run only inside
# scripts/test-promotions.sh with ULM_PR_RECALL_MUTATIONS=1. The clean run must pass first. Every plant must be found exactly once.
#   agent-job test -- scripts/recall-mutations.sh                                 unit plants
#   ULM_PR_RECALL_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh        stack plants
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/recall components/self-mastery/__tests__/recall.test.tsx components/self-mastery/__tests__/book-detail-read.test.tsx "app/(app)/__tests__/recall-page.test.tsx" "app/(app)/__tests__/recall-actions.test.ts")
STACK=(integration-promotions/recall.itest.ts)
if [ -n "${ULM_PR_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi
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

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.promotions.config.ts --reporter=verbose "${STACK[@]}" 2>&1
  else npx vitest run --reporter=verbose "${UNIT[@]}" 2>&1; fi
}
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
  if [ "$2" -eq 0 ]; then echo "PLANT $1 ($MODE): NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1 ($MODE): RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$3" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1 ($MODE): caught -> $first"; fi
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
plant() { # name file old new : unit
  [ "$MODE" = unit ] && one "$@"
  return 0
}
splant() { # name file old new : database test
  [ "$MODE" = stack ] && one "$@"
  return 0
}

MIG=supabase/migrations/20261203000600_book_recalls.sql
RULES=lib/self-mastery/recall/rules.ts
STORE=lib/self-mastery/recall/store.ts
AI=lib/self-mastery/recall/suggest.ts
ACT="app/(app)/library/[bookId]/recall/actions.ts"
PAGE="app/(app)/library/[bookId]/recall/page.tsx"
WRITER=components/self-mastery/recall-writer.tsx
COMPARE=components/self-mastery/recall-compare.tsx
VIEW=components/self-mastery/recall-view.tsx
SUMMARY=components/self-mastery/recall-summary.ts
BOOK=components/self-mastery/book-detail-view.tsx

out=$(run_tests) || { echo "THE CLEAN RUN FAILED ($MODE)"; echo "$out" | tail -25; exit 1; }
echo "clean run ($MODE): passes"

# ---- reading ----
plant book_of_anyone "$STORE" '.eq("id", bookId).eq("user_id", userId).eq("status", "ready")' '.eq("id", bookId).eq("status", "ready")'
plant binned_book_shown "$STORE" '.is("deleted_at", null)' ''
plant unfinished_book_shown "$STORE" '.eq("status", "ready").is' '.is'
plant titles_read_before_done "$STORE" '.select("id", { count: "exact", head: true })' '.select("id, title", { count: "exact", head: true })'
plant archived_ideas_counted "$STORE" '.eq("book_id", bookId).eq("status", "active");' '.eq("book_id", bookId);'
plant other_books_recalls_listed "$STORE" '.eq("user_id", userId).eq("book_id", bookId).order("made_at"' '.eq("user_id", userId).order("made_at"'
plant oldest_first "$STORE" '.order("made_at", { ascending: false })' '.order("made_at", { ascending: true })'
plant recalls_failed_as_none "$STORE" '  if (recalls.error) throw recalls.error;
' ''
plant count_failed_as_zero "$STORE" '  if (lessons.error) throw lessons.error;
' ''
plant marks_failed_as_none "$STORE" '      if (error) throw error;
      all.push' '      if (error) break;
      all.push'
plant ideas_failed_as_none "$STORE" '    if (error) throw error;
    lessons.push' '    if (error) continue;
    lessons.push'
plant recall_failed_as_missing "$STORE" '  if (recall.error) throw recall.error;
' ''
plant missing_tables_break_page "$STORE" '  if (isTableMissing(recalls.error)) return { ...empty, available: false };
' ''
plant one_page_of_marks "$STORE" '      if ((data ?? []).length < PAGE) break;' '      break;'
plant one_chunk_of_ideas "$STORE" 'at < ids.length; at += IDS' 'at < Math.min(ids.length, IDS); at += IDS'
plant book_order_lost "$STORE" '(a.rank ?? last) - (b.rank ?? last) || ' ''
plant recall_of_another_book "$STORE" '.eq("book_id", bookId).eq("id", recallId)' '.eq("id", recallId)'
plant silent_unsaved_mark "$STORE" '  if ((data ?? []).length !== 1) throw new Error("setMark: no such idea in that recall");
' ''
plant nul_not_removed "$STORE" 'storable(text).replace' 'text.replace'
plant long_text_cut "$STORE" 'storable(text).replace(/\r\n?/g, "\n");' 'storable(text).replace(/\r\n?/g, "\n").slice(0, 20000);'
plant not_set_up_is_an_error "$STORE" ' || error.code === "PGRST202"' ''
plant unmarked_not_counted "$RULES" 'unmarked: n(null)' 'unmarked: 0'
# ---- AI ----
plant ai_tries_again "$AI" 'retry: { maxAttempts: 1 }' 'retry: { maxAttempts: 2 }'
plant ai_text_closes_block "$AI" '.replace(/</g, "\\u003c")' ''
plant ai_all_ideas "$AI" 'recall.ideas.slice(0, AI_MAX_IDEAS)' 'recall.ideas'
plant ai_conflict_kept "$AI" '  for (const n of unsure) out.delete(n);
' ''
plant ai_any_group "$AI" ' || !isMark(group)' ''
plant ai_limit_not_told "$AI" 'if (reply.monthlyCapBlocked)' 'if (false)'
plant ai_provider_words_shown "$AI" 'message: "Your AI provider didn'\''t answer. Nothing was changed."' 'message: reply.message ?? ""'
plant ai_empty_answer_ok "$AI" ' || read.size === 0' ''
plant ai_sends_without_recall "$AI" '    if (!recall || recall.ideas.length === 0)' '    if (!recall)'
# ---- actions and page ----
plant blank_saved "$ACT" '  if (!kept.trim()) return { status: "empty" };
' ''
plant long_text_saved "$ACT" '  if (kept.length > MAX_WRITTEN_CHARS) return { status: "too_long" };' ''
plant limit_before_line_ends "$ACT" 'const RAW_MAX = MAX_WRITTEN_CHARS * 4;' 'const RAW_MAX = MAX_WRITTEN_CHARS;'
plant uncleaned_text_saved "$ACT" 'saveRecall(supabase, book.data, id.data, kept)' 'saveRecall(supabase, book.data, id.data, text.data)'
plant refusal_rereads_page "$ACT" 'if (status === "saved" || status === "replaced" || status === "kept") revalidatePath' 'revalidatePath'
plant failed_mark_ok "$ACT" 'await setMark(supabase, userId, recall.data, lesson.data, group.data);
  } catch {
    return { ok: false };' 'await setMark(supabase, userId, recall.data, lesson.data, group.data);
  } catch {
    return { ok: true };'
plant failed_accept_ok "$ACT" 'now = await setMarkIfUnmarked(supabase, userId, recall.data, lesson.data, group.data);
  } catch {
    return { ok: false };' 'now = await setMarkIfUnmarked(supabase, userId, recall.data, lesson.data, group.data);
  } catch {
    return { ok: true, mark: group.data };'
plant failed_read_as_none "$PAGE" '    return <RecallFailed bookId={bookId} />;' '    return <RecallView book={{ bookId, bookTitle: "", available: true, ideas: 0, past: [] }} userId={user.id} timezone="UTC" />;'
plant key_check_breaks_page "$PAGE" '.catch(() => ({ usable: false }))' ''
plant ai_button_without_key "$PAGE" ')).usable;' ')) !== null;'
plant unknown_recall_shown "$PAGE" ' || (book.available && r !== undefined && !recall)' ''
plant page_in_utc "$PAGE" '(await getProfile())?.timezone ?? "UTC"' '"UTC"'
# ---- the box ----
plant draft_not_kept "$WRITER" 'setKept(writeDraft(key, text ? next : null));' 'setKept(true);'
plant draft_shared_by_people "$WRITER" '`ulm.recall-draft.v1:${userId}:${bookId}`' '`ulm.recall-draft.v1:${bookId}`'
plant new_id_after_failed_save "$WRITER" '      setProblem({ failure: out.failure, message: out.message });
      return;' '      setProblem({ failure: out.failure, message: out.message });
      setDraft({ id: crypto.randomUUID(), text: draft.text });
      return;'
# ---- accepting a suggestion never writes over a mark saved meanwhile ----
plant kept_own_unsaid "$COMPARE" '    if (done && done.now !== suggested) setKeptOwn((n) => n + 1);
' ''
plant accept_shows_the_suggestion "$COMPARE" '      return r.mark;
' '      return suggested;
'
plant accept_by_plain_write "$ACT" 'now = await setMarkIfUnmarked(supabase, userId, recall.data, lesson.data, group.data);' 'await setMark(supabase, userId, recall.data, lesson.data, group.data); now = group.data;'
splant db_accept_over_other_mark "$STORE" '.eq("lesson_id", lessonId).is("mark", null)' '.eq("lesson_id", lessonId)'
splant db_accept_claims_unsaved "$STORE" 'if (!data || !isMark(data.mark)) throw new Error("setMarkIfUnmarked: not saved");' 'if (!data || !isMark(data.mark)) return mark;'
plant new_id_after_reload "$WRITER" 'setDraft(readDraft(key) ?? { id: crypto.randomUUID(), text: "" });' 'setDraft({ id: crypto.randomUUID(), text: readDraft(key)?.text ?? "" });'
plant text_dropped_on_failure "$WRITER" '    if (!out.ok) {
      setBusy(false);' '    if (!out.ok) {
      writeDraft(key, null);
      setBusy(false);'
plant kept_same_id "$WRITER" 'const fresh = { id: crypto.randomUUID(), text: draft.text };' 'const fresh = { id: draft.id, text: draft.text };'
plant saved_text_stays "$WRITER" '      writeDraft(key, null);
      router.push' '      router.push'
plant claims_kept_when_not "$WRITER" '{kept ? KEPT_WORDS : NOT_KEPT_WORDS}' '{KEPT_WORDS}'
plant done_offline "$WRITER" 'disabled={!online || busy || over > 0 || !draft?.text.trim()}' 'disabled={busy || over > 0 || !draft?.text.trim()}'
plant done_twice "$WRITER" 'disabled={!online || busy || over > 0 || !draft?.text.trim()}' 'disabled={!online || over > 0 || !draft?.text.trim()}'
plant done_when_too_long "$WRITER" 'disabled={!online || busy || over > 0 || !draft?.text.trim()}' 'disabled={!online || busy || !draft?.text.trim()}'
plant paste_cut_by_the_box "$WRITER" '        disabled={draft === null || busy}' '        maxLength={MAX_WRITTEN_CHARS}
        disabled={draft === null || busy}'
plant claims_not_saved "$WRITER" '  failed: UNKNOWN_WORDS,' '  failed: "Couldn'\''t save it. Your text is still here; try again.",'
# ---- comparing ----
plant mark_shown_before_saved "$COMPARE" 'if (!(await markIdea(recall.id, lessonId, mark)).ok)' 'setMarks((m) => ({ ...m, [lessonId]: mark })); if (!(await markIdea(recall.id, lessonId, mark)).ok)'
plant no_taking_off "$COMPARE" 'mark === m ? null : m, `mark' 'm, `mark'
plant keyboard_lost "$COMPARE" '    refocus.current = focus(now);
' ''
plant accept_all_over_own_marks "$COMPARE" 'marks[i.lessonId] === null && suggestions[i.lessonId]' 'suggestions[i.lessonId]'
plant accept_all_goes_on "$COMPARE" 'suggestions[i.lessonId]!, false))) break;' 'suggestions[i.lessonId]!, false))) continue;'
plant accept_all_unguarded "$COMPARE" 'const busy = accepting || saving.has(i.lessonId);' 'const busy = saving.has(i.lessonId);'
plant ai_marks_by_itself "$COMPARE" '      setSuggestions(r.suggestions);
' '      setSuggestions(r.suggestions);
      setMarks((m) => ({ ...m, ...r.suggestions }));
'
plant ai_button_always "$COMPARE" '{hasKey ? (' '{true ? ('
plant ai_short_wait "$COMPARE" 'timeoutMs: SLOW_SAVE_TIMEOUT_MS, ' ''
plant missed_without_review_link "$COMPARE" '{mark === "missed" ? (' '{false ? ('
plant marking_offline "$COMPARE" 'disabled={!online || busy} onClick={() => void save(i.lessonId, mark === m' 'disabled={busy} onClick={() => void save(i.lessonId, mark === m'
# ---- words ----
plant not_said_not_a_review "$VIEW" '<p className="text-xs text-muted-foreground">{NOT_REVIEW_WORDS}</p>' ''
plant dates_in_utc "$VIEW" 'timeZone: timezone' 'timeZone: "UTC"'
plant box_without_ideas "$VIEW" ') : book.ideas === 0 ? (' ') : false ? ('
plant unmarked_not_said "$SUMMARY" '${c.unmarked > 0 ? ` · ${c.unmarked} not marked` : ""}' ''
plant no_link_on_book "$BOOK" 'href={`/library/${bookId}/recall`}' 'href={`/library/${bookId}`}'

# ---- the app's own code against the real database ----
splant db_unfinished_book "$STORE" '.eq("status", "ready").is' '.is'
splant db_archived_counted "$STORE" '.eq("book_id", bookId).eq("status", "active");' '.eq("book_id", bookId);'
splant db_order_lost "$STORE" '(a.rank ?? last) - (b.rank ?? last) || ' ''
splant db_silent_unsaved_mark "$STORE" '  if ((data ?? []).length !== 1) throw new Error("setMark: no such idea in that recall");
' ''

if [ "$MODE" = stack ]; then
  apply() { docker exec -i "$ULM_PR_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1; }
  fileplant() { # name old new : the database file with ONE change, applied to the running database; the real file is applied again afterwards
    wanted "$1" || return 0
    n=$((n + 1))
    if ! change "$MIG" "$PLANTED" "$2" "$3"; then echo "PLANT $1: PATTERN NOT FOUND (or found more than once)"; bad=$((bad + 1)); return; fi
    apply < "$PLANTED" >/dev/null 2>&1 || { echo "PLANT $1: THE PLANTED FILE DID NOT APPLY"; bad=$((bad + 1)); apply < "$MIG" >/dev/null 2>&1; return; }
    out=$(run_tests); rc=$?
    restored=$(apply < "$MIG" 2>&1) || { echo "PLANT $1: COULD NOT RESTORE"; echo "$restored" | tail -5; exit 1; }
    verdict "$1" $rc "$out"
  }
  sqlplant() { # name sql-that-weakens [sql-that-undoes-before-the-file-is-applied-again]
    wanted "$1" || return 0
    n=$((n + 1))
    echo "$2" | apply >/dev/null || { echo "PLANT $1: SQL FAILED"; bad=$((bad + 1)); return; }
    out=$(run_tests); rc=$?
    { echo "${3:-select 1};"; cat "$MIG"; } | apply >/dev/null 2>&1 || { echo "PLANT $1: COULD NOT RESTORE"; exit 1; }
    verdict "$1" $rc "$out"
  }
  sqlplant sql_everyone_reads_recalls "alter policy book_recalls_own_row on public.book_recalls using (true) with check (true)"
  sqlplant sql_everyone_reads_marks "alter policy book_recall_ideas_own_row on public.book_recall_ideas using (true) with check (true)"
  sqlplant sql_connector_recalls "drop policy book_recalls_no_connector on public.book_recalls"
  sqlplant sql_connector_marks "drop policy book_recall_ideas_no_connector on public.book_recall_ideas"
  sqlplant sql_app_may_add_idea_rows "alter policy book_recall_ideas_no_connector on public.book_recall_ideas with check (true)"
  sqlplant sql_date_may_change "grant update on public.book_recalls to authenticated"
  sqlplant sql_idea_may_move "grant update on public.book_recall_ideas to authenticated"
  sqlplant sql_signed_out_saves "grant execute on function public.save_recall(uuid, uuid, text) to anon"
  sqlplant sql_signed_out_reads "grant select on public.book_recalls to anon"
  fileplant save_no_wait_for_each_other "  perform pg_advisory_xact_lock(hashtextextended('recall:' || caller::text || ':' || p_id::text, 0));" "  null;"
  fileplant save_on_any_book "where id = p_book_id and user_id = caller and status = 'ready' and deleted_at is null) then" "where id = p_book_id) then"
  fileplant save_on_binned_book "and status = 'ready' and deleted_at is null) then" "and status = 'ready') then"
  fileplant save_on_unfinished_book "and status = 'ready' and deleted_at is null) then" "and deleted_at is null) then"
  fileplant save_moves_to_other_book "    if held <> p_book_id then" "    if false then"
  fileplant save_over_marked "      return 'kept';" "      null;"
  fileplant save_again_ignored "    update public.book_recalls set written = p_written where user_id = caller and id = p_id;" "    null;"
  fileplant save_archived_ideas "and l.book_id = p_book_id and l.status = 'active';" "and l.book_id = p_book_id;"
  fileplant save_every_books_ideas "where l.user_id = caller and l.book_id = p_book_id and l.status" "where l.user_id = caller and l.status"
  fileplant save_without_ideas "    raise exception 'save_recall: this book has no ideas';" "    null;"
  # each rule the database holds on its own, loosened on its own
  fk() { # name table constraint weak real
    sqlplant "$1" "alter table public.$2 drop constraint $3; alter table public.$2 add constraint $3 $4 not valid" "delete from public.book_recalls; alter table public.$2 drop constraint $3; alter table public.$2 add constraint $3 $5"
  }
  fk sql_recall_on_any_book book_recalls book_recalls_book_fkey "foreign key (book_id) references public.books (id) on delete cascade" "foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade"
  fk sql_idea_of_any_lesson book_recall_ideas book_recall_ideas_lesson_fkey "foreign key (lesson_id) references public.lessons (id) on delete cascade" "foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade"
  fk sql_idea_outlives_lesson book_recall_ideas book_recall_ideas_lesson_fkey "check (true)" "foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete cascade"
  fk sql_any_mark book_recall_ideas book_recall_ideas_mark "check (true)" "check (mark in ('remembered', 'partly', 'missed'))"
  fk sql_blank_text book_recalls book_recalls_written_length "check (length(written) <= 20000)" "check (length(btrim(written, E' \\t\\r\\n')) > 0 and length(written) <= 20000)"
  fk sql_endless_text book_recalls book_recalls_written_length "check (length(btrim(written, E' \\t\\r\\n')) > 0)" "check (length(btrim(written, E' \\t\\r\\n')) > 0 and length(written) <= 20000)"
fi
echo "$MODE plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
