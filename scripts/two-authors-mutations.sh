#!/bin/bash
# Planted mistakes for "How would both authors handle this?" (card F14): break ONE rule (the file is restored from a saved copy after each run) and confirm
# a test FAILS. The clean run must pass first. Every plant must be found exactly once. No Docker; the AI is a made-up one.
#   agent-job test -- scripts/two-authors-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/self-mastery/two-authors components/self-mastery/__tests__/two-authors.test.tsx components/self-mastery/__tests__/concept-map.test.tsx "app/(app)/__tests__/two-authors-actions.test.ts" "app/(app)/__tests__/two-authors-page.test.tsx")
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

BOOKS=lib/self-mastery/two-authors/books.ts
RULES=lib/self-mastery/two-authors/rules.ts
ASK=lib/self-mastery/two-authors/ask.ts
ACT="app/(app)/library/concepts/two-authors/actions.ts"
PAGE="app/(app)/library/concepts/two-authors/page.tsx"
VIEW=components/self-mastery/two-authors-view.tsx
FORM=components/self-mastery/two-authors-form.tsx
MAP=components/self-mastery/concept-map.tsx

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -25; exit 1; }
echo "clean run: passes"

# ---- reading ----
plant unfinished_book_offered "$BOOKS" '.eq("status", "ready").is("deleted_at", null).order("title")' '.is("deleted_at", null).order("title")'
plant binned_book_offered "$BOOKS" '.is("deleted_at", null).order("title")' '.order("title")'
plant books_of_anyone_offered "$BOOKS" '.select("id, title, author").eq("user_id", userId)' '.select("id, title, author")'
plant book_without_ideas_offered "$BOOKS" 'return books.filter((b) => withIdeas.has(b.id))' 'return books'
plant archived_idea_makes_a_book "$BOOKS" '.select("book_id").eq("user_id", userId).eq("status", "active")' '.select("book_id").eq("user_id", userId)'
plant one_page_of_books "$BOOKS" '    if ((data ?? []).length < PAGE) break;
  }
  const withIdeas' '    break;
  }
  const withIdeas'
plant one_chunk_of_books "$BOOKS" 'at < books.length; at += IDS' 'at < Math.min(books.length, IDS); at += IDS'
plant failed_books_as_none "$BOOKS" '    if (error) throw error;
    books.push' '    if (error) break;
    books.push'
plant failed_ideas_as_none "$BOOKS" '      if (error) throw error;
      for' '      if (error) break;
      for'
plant sends_anyones_book "$BOOKS" '.select("title, author").eq("id", bookId).eq("user_id", userId)' '.select("title, author").eq("id", bookId)'
plant sends_unfinished_book "$BOOKS" '.eq("id", bookId).eq("user_id", userId).eq("status", "ready")' '.eq("id", bookId).eq("user_id", userId)'
plant sends_binned_book "$BOOKS" '.eq("status", "ready").is("deleted_at", null).maybeSingle()' '.eq("status", "ready").maybeSingle()'
plant failed_book_read_as_missing "$BOOKS" '  if (book.error) throw book.error;
' ''
plant failed_idea_read_as_missing "$BOOKS" '  if (error) throw error;
  if (!data || data.length === 0) return null;' '  if (!data || data.length === 0) return null;'
plant sends_every_idea "$BOOKS" '.limit(IDEAS_PER_BOOK)' '.limit(1000)'
plant sends_archived_ideas "$BOOKS" '.eq("book_id", bookId)
    .eq("status", "active")' '.eq("book_id", bookId)'
plant book_page_order_lost "$BOOKS" '    .order("rank", { ascending: true, nullsFirst: false })
' ''
plant total_is_what_was_sent "$BOOKS" 'total: count ?? data.length' 'total: data.length'
plant nul_kept "$RULES" '.replace(/\u0000/g, "")' ''
plant blank_ends_kept "$RULES" '.replace(/\r\n?/g, "\n").trim()' '.replace(/\r\n?/g, "\n")'
# ---- asking ----
plant tries_again "$ASK" 'retry: { maxAttempts: 1 }' 'retry: { maxAttempts: 2 }'
plant text_closes_its_block "$ASK" '.replace(/</g, "\\u003c")' ''
plant long_fields_whole "$ASK" 't.length > FIELD_CHARS ?' 'false ?'
plant sends_with_one_book "$ASK" 'if (!a || !b) return' 'if (!a && !b) return'
plant limit_not_told "$ASK" 'if (reply.monthlyCapBlocked)' 'if (false)'
plant provider_words_shown "$ASK" 'message: "Your AI provider didn'\''t answer. Your problem is still here."' 'message: reply.message ?? ""'
plant half_answer_without_comparison "$ASK" 'return a && b && compare ?' 'return a && b ?'
plant empty_part_shown "$ASK" '    if (!answer) return null;
' ''
plant other_books_idea_named "$ASK" '`^${side}([1-9][0-9]*)$`' '`^[ab]([1-9][0-9]*)$`'
plant unsent_idea_named "$ASK" 'at >= 0 && at < sent' 'at >= 0'
plant idea_listed_twice "$ASK" '[...new Set(used)]' 'used'
plant comparison_many_lines "$ASK" '.replace(/\s+/g, " ")' ''
# ---- action and page ----
plant same_book_asked "$ACT" '  if (a.data === b.data) return { status: "same_book" };
' ''
plant blank_asked "$ACT" '  if (!asked) return { status: "empty" };
' ''
plant long_problem_sent "$ACT" '  if (asked.length > MAX_PROBLEM_CHARS) return { status: "too_long" };
' ''
plant huge_value_looked_at "$ACT" '  if (problem.length > RAW_MAX) return { status: "too_long" };
' ''
plant uncleaned_problem_sent "$ACT" 'askTwoAuthors(supabase, userId, a.data, b.data, asked)' 'askTwoAuthors(supabase, userId, a.data, b.data, problem)'
plant failed_read_as_no_books "$PAGE" '    books = null;
  }' '    books = [];
  }'
plant no_key_claimed_after_failed_check "$PAGE" '      () => false,
' '      () => true,
'
plant no_key_claimed_when_unsure "$PAGE" '!k.usable && k.providerLabel !== undefined' '!k.usable'
plant one_book_is_enough "$VIEW" 'books.length < 2 ?' 'books.length < 1 ?'
# ---- the form ----
plant two_presses_two_requests "$FORM" '    if (asking.current) return;
' ''
plant earlier_answer_stays "$FORM" '    setResult(null);
    const asked' '    const asked'
plant question_follows_the_box "$FORM" '            {result.asked}' '            {problem}'
plant too_long_pressable "$FORM" ' || over > 0}' '}'
plant box_cuts_a_paste "$FORM" '<textarea id="problem" ' '<textarea id="problem" maxLength={MAX_PROBLEM_CHARS} '
plant same_book_pressable "$FORM" ' || a === b ||' ' ||'
plant offline_pressable "$FORM" 'disabled={!online || busy' 'disabled={busy'
plant no_key_pressable "$FORM" ' || noKey ||' ' ||'
plant gives_up_early "$FORM" 'timeoutMs: SLOW_SAVE_TIMEOUT_MS, ' ''
plant opinion_unsaid "$FORM" '<p className="text-sm text-muted-foreground">{OPINION_WORDS}</p>' ''
plant not_kept_unsaid "$FORM" '{SENT_WORDS} {NOT_KEPT_WORDS}' '{SENT_WORDS}'
plant part_sent_unsaid "$FORM" 'part.sent < part.total ?' 'false ?'
plant named_nothing_unsaid "$FORM" '{part.ideas.length === 0 ? (' '{false ? ('
plant signed_out_without_a_way "$FORM" '      setSignedOut(out.failure === "signed_out");
' ''
plant link_with_one_book "$MAP" '{map.bookCount > 1 ? (
        <Link href="/library/concepts/two-authors"' '{map.bookCount > 0 ? (
        <Link href="/library/concepts/two-authors"'
plant claims_the_books_own_order "$RULES" ', which need not be the book'\''s own order' ''
echo "plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
