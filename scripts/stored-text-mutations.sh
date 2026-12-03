#!/bin/bash
# Planted mistakes for "half characters and NULs in older save paths": undo ONE cleaning and confirm that its test on the real local database FAILS
# (a run that fails without a failing test does not count). Runs only inside the stack of scripts/test-ingestion-timer.sh:
#   ULM_IT_MUTATIONS=1 agent-job test -- scripts/test-ingestion-timer.sh
# The clean run must pass first. Files are changed in place and restored from saved copies: do not touch the folder while it runs.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
[ -n "${ULM_IT_DB_CONTAINER:-}" ] || { echo "run through scripts/test-ingestion-timer.sh with ULM_IT_MUTATIONS=1"; exit 2; }
TEST=integration/stored-text.itest.ts
bad=0; n=0
ORIG=$(mktemp); CUR=""
restore() { [ -n "$CUR" ] && cp "$ORIG" "$CUR"; CUR=""; }
trap 'restore; rm -f "$ORIG"' EXIT
trap 'exit 130' INT TERM
UNIT=("app/(app)/settings/__tests__/api-key-actions.test.ts" lib/self-mastery/own-context/__tests__/fields.test.ts)
run_tests() { # [name filter | "unit"]
  local base=(npx vitest run --config vitest.integration.config.ts "$TEST" --reporter=verbose)
  if [ "${1:-}" = unit ]; then npx vitest run "${UNIT[@]}" --reporter=verbose 2>&1
  elif [ -n "${1:-}" ]; then "${base[@]}" -t "$1" 2>&1
  else "${base[@]}" 2>&1; fi
}
plant() { # name file old new test-name-filter
  [ -z "${ONLY:-}" ] || [[ ",$ONLY," == *",$1,"* ]] || return 0
  n=$((n + 1)); cp "$2" "$ORIG"; CUR="$2"
  if ! python3 - "$2" "$3" "$4" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) < 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $1: PATTERN NOT FOUND"; bad=$((bad + 1)); restore; return; fi
  out=$(run_tests "$5"); rc=$?; restore
  first=$(echo "$out" | grep -m1 -E '×' | cut -c1-170)
  if [ $rc -eq 0 ]; then echo "PLANT $1: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  elif [ -z "$first" ]; then echo "PLANT $1: RUN FAILED WITH NO FAILING TEST (not counted)"; echo "$out" | tail -8; bad=$((bad + 1))
  else echo "PLANT $1: caught -> $first"; fi
}
out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -40; exit 1; }
out=$(run_tests unit) || { echo "THE CLEAN UNIT RUN FAILED"; echo "$out" | tail -40; exit 1; }
echo "clean run: passes"

I=lib/self-mastery/ingestion
plant page_text_as_it_came $I/text-repair.ts 'text: storable(dehyphenate(collapseLigatures(p.text))),' 'text: dehyphenate(collapseLigatures(p.text)),' "NUL in a Markdown|very long run"
plant hard_cut_splits $I/chunk.ts 'const head = cutWhole(rest, HARD_CAP_CHARS);' 'const head = rest.slice(0, HARD_CAP_CHARS);' "very long run"
plant chapter_name_as_it_came $I/persist-sections.ts 'title: storable(s.title),' 'title: s.title,' "chapter name|bookmarks"
plant upload_title 'app/(app)/personal/self-mastery-actions.ts' 'typeof title === "string" ? storable(title).trim()' 'typeof title === "string" ? title.trim()' "author name with an emoji"
plant upload_author 'app/(app)/personal/self-mastery-actions.ts' 'cutWhole(storable(author).trim(), 300)' 'storable(author).trim().slice(0, 300)' "author name with an emoji"
plant lesson_title $I/stage-apply.ts 'title: storable(c.title),' 'title: c.title,' "whole book arrive"
plant lesson_claim $I/stage-apply.ts 'coreClaim: storable(c.coreClaim),' 'coreClaim: c.coreClaim,' "whole book arrive"
plant lesson_other_texts $I/stage-apply.ts 'mechanism: clean(c.mechanism), actionTemplate: clean(c.actionTemplate),' '' "whole book arrive"
plant card_texts $I/stage-apply.ts 'prompt: storable(c.prompt), answer: storable(c.answer)' 'prompt: c.prompt, answer: c.answer' "whole book arrive"
plant summary $I/summarize-sections.ts 'summary: storable(summary),' 'summary,' "section summaries"
plant attempt_error $I/telemetry.ts 'error: result.error ? storable(result.error) : null,' 'error: result.error ?? null,' "processing error"
plant job_error $I/fail-book.ts 'last_error: storable(params.jobErrorMessage)' 'last_error: params.jobErrorMessage' "processing error"
plant book_error $I/fail-book.ts 'error_message: storable(params.bookErrorMessage)' 'error_message: params.bookErrorMessage' "processing error"
plant agent_reason_cut $I/failure-messages.ts 'cutWhole(storable(reason).replace(/\s+/g, " ").trim(), 160)' 'storable(reason).replace(/\s+/g, " ").trim().slice(0, 160)' "agent gives up"
plant agent_fail_reason lib/agent-jobs/core.ts 'p_reason: storable(args.reason),' 'p_reason: args.reason,' "agent gives up"
plant agent_feedback lib/agent-jobs/kinds.ts 'feedback: storable(parsed.data.feedback),' 'feedback: parsed.data.feedback,' "connected agent for feedback"
plant agent_teach_back lib/agent-jobs/kinds.ts 'gapFeedback: storable(parsed.data.gapFeedback), followUpQuestions: parsed.data.followUpQuestions.map(storable)' 'gapFeedback: parsed.data.gapFeedback, followUpQuestions: parsed.data.followUpQuestions' "connected agent for feedback"
plant reader_title lib/reader/server/validate.ts 'return cutWhole(t, MAX_TITLE_CHARS);' 'return t.slice(0, MAX_TITLE_CHARS);' "given title and author"
plant reader_author lib/reader/server/validate.ts 'return a ? cutWhole(a, MAX_AUTHOR_CHARS) : null;' 'return a ? a.slice(0, MAX_AUTHOR_CHARS) : null;' "given title and author"
plant highlight_cut lib/reader/server/validate.ts 'cutWhole(storable(o.text).replace(/\s+/g, " ").trim(), MAX_HIGHLIGHT_CHARS)' 'storable(o.text).replace(/\s+/g, " ").trim().slice(0, MAX_HIGHLIGHT_CHARS)' "long highlight"
plant note_cut lib/reader/server/validate.ts 'cutWhole(storable(o.note).trim(), MAX_NOTE_CHARS)' 'storable(o.note).trim().slice(0, MAX_NOTE_CHARS)' "long highlight"
plant import_title lib/reader/server/core.ts 'patch.title = cutWhole(storable(doc.title), 200) || "Untitled";' 'patch.title = doc.title.slice(0, 200);' "first words are long|own title and author"
plant import_author lib/reader/server/core.ts 'patch.author = cutWhole(storable(doc.author), 200) || null;' 'patch.author = doc.author.slice(0, 200);' "own title and author"
plant rename_title lib/self-mastery/book-admin.ts 'return cutWhole(title, MAX_TITLE_CHARS);' 'return title.slice(0, MAX_TITLE_CHARS);' "given title and author"
plant rename_author lib/self-mastery/book-admin.ts 'const author = storable(value).replace' 'const author = String(value).replace' "given title and author"
plant typed_input_cut lib/self-mastery/action-input.ts 'cutWhole(storable(value).trim(), max)' 'storable(value).trim().slice(0, max)' "trying a lesson|connected agent for feedback"
plant typed_input_nul lib/self-mastery/action-input.ts 'cutWhole(storable(value).trim(), max)' 'cutWhole(value.trim(), max)' "trying a lesson"
plant review_answer lib/self-mastery/session/build-session.ts 'p_answered_text: storable(input.answeredText),' 'p_answered_text: input.answeredText,' "typed answer holds a NUL"
plant queued_answer lib/self-mastery/session/offline-queue.ts 'p_answered_text: storable(item.answeredText),' 'p_answered_text: item.answeredText,' "queued on the device"
plant queued_feedback lib/self-mastery/session/offline-queue.ts '(item.aiFeedback === null ? null : storable(item.aiFeedback))' 'item.aiFeedback' "queued on the device"
plant queued_lost_reply lib/self-mastery/session/offline-queue.ts '(item.answeredText == null ? null : storable(item.answeredText))' '(item.answeredText ?? null)' "queued on the device"
plant own_note lib/self-mastery/session/build-session.ts 'response: input.response === null ? null : storable(input.response),' 'response: input.response,' "note written after a review"
plant app_name lib/mcp/oauth.ts '? cutWhole(storable(clientNameRaw).trim(), 200)' '? storable(clientNameRaw).trim().slice(0, 200)' "connected app"
plant audit_key lib/mcp/audit.ts 'out[cutWhole(storable(k), 80)]' 'out[k.slice(0, 80)]' "connected app"
plant audit_value lib/mcp/audit.ts ': storable(value);' ': value;' "connected app"
plant audit_words lib/mcp/audit.ts 'operation: storable(entry.operation),' 'operation: entry.operation,' "connected app"
plant key_label 'app/(app)/settings/api-key-actions.ts' 'cutWhole(storable(label).trim(), MAX_LABEL_LENGTH)' 'label.trim().slice(0, MAX_LABEL_LENGTH)' unit
plant about_you lib/self-mastery/own-context/fields.ts 'const text = storable(value).trim();' 'const text = value.replace(/\u0000/g, "").trim();' unit
echo "planted mistakes: $n planted, $bad not caught"
[ $bad -eq 0 ]
