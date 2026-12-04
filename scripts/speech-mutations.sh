#!/bin/bash
# Planted mistakes for "Speak your answer" (card F12): break ONE rule (the file is restored from a saved copy after each run) and confirm a test FAILS.
# The clean run must pass first. Every plant must be found exactly once. No Docker, no real microphone (a made-up recognizer).
#   agent-job test -- scripts/speech-mutations.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
UNIT=(lib/client/__tests__/speech.test.ts components/shared/__tests__ components/feed components/self-mastery/__tests__/teach-back-panel.test.tsx components/self-mastery/session/__tests__/retrieval-session-overlay.test.tsx lib/security)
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

WORDS=lib/client/speech.ts
HOOK=components/shared/use-dictation.ts
BUTTON=components/shared/speak-answer.tsx
REVIEW=components/self-mastery/session/retrieval-session-overlay.tsx
EXPLAIN=components/self-mastery/teach-back-panel.tsx
FEED=components/feed/feed-screen.tsx
HEADERS=lib/security/headers.ts

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -25; exit 1; }
echo "clean run: passes"

# ---- the words and times ----
plant no_space_between "$WORDS" ': `${value} ${phrase}`' ': `${value}${phrase}`'
plant space_doubled "$WORDS" 'value === "" || /\s$/.test(value)' 'value === ""'
plant spoken_words_cut "$WORDS" 'next.length > max ? null : next' 'next.slice(0, max)'
plant one_over_the_limit "$WORDS" 'next.length > max ? null' 'next.length > max + 1 ? null'
plant no_speech_after_words "$WORDS" 'return heard ? null : "nothing";' 'return "nothing";'
plant own_stop_called_a_problem "$WORDS" '  if (code === "aborted") return null;
' ''
plant refusal_unnamed "$WORDS" 'code === "not-allowed" || ' ''
plant where_sound_goes_unsaid "$WORDS" ' (Chrome does)' ''
plant silence_for_ever "$WORDS" 'SILENCE_MS = 8_000' 'SILENCE_MS = 800_000'
# ---- the listening ----
plant second_press_ignored "$HOOK" '    if (current.current) finish(current.current);
    else if' '    if'
plant press_starts_while_stopped "$HOOK" 'else if (!stop) start();' 'else start();'
plant told_to_stop_ignored "$HOOK" '    if (stop) cut();
' ''
plant hidden_page_listens "$HOOK" 'if (document.visibilityState === "hidden") cut();' ''
plant left_page_listens "$HOOK" '    window.addEventListener("pagehide", cut);
' ''
plant gone_card_listens "$HOOK" '      window.removeEventListener("pagehide", cut);
      cut();
' '      window.removeEventListener("pagehide", cut);
'
plant late_words_taken "$HOOK" '        if (current.current !== s) return;
        quiet(SILENCE_MS);' '        quiet(SILENCE_MS);'
plant guesses_added "$HOOK" 'if (!result?.isFinal || s.taken.has(i)) continue;' 'if (!result || s.taken.has(i)) continue;'
plant repeats_added "$HOOK" 'if (!result?.isFinal || s.taken.has(i)) continue;' 'if (!result?.isFinal) continue;'
plant full_box_keeps_listening "$HOOK" '            cut();
            return;' '            return;'
plant silence_not_stopped "$HOOK" 's.silence = setTimeout(() => finish(s), ms);' 's.silence = undefined;'
plant speaking_does_not_put_off_silence "$HOOK" '        quiet(SILENCE_MS);
        for' '        for'
plant no_longest_time "$HOOK" '      s.longest = setTimeout(() => finish(s), MAX_LISTEN_MS);
' ''
plant deaf_stop_waits_for_ever "$HOOK" '      s.grace = setTimeout(() => {
' '      s.grace = setTimeout(() => {
        return;
'
plant off_while_still_finishing "$HOOK" 'setState("finishing");' 'setState("off");'
plant two_boxes_listen "$HOOK" '    cutOther?.();
' ''
plant nothing_heard_unsaid "$HOOK" ': s.heard ? null : "nothing");' ': null);'
plant refused_start_unsaid "$HOOK" '      cut();
      setProblem("failed");' '      cut();'
plant one_phrase_only "$HOOK" 'recognition.continuous = true;' 'recognition.continuous = false;'
plant button_in_server_page "$HOOK" '() => constructorOf() !== undefined, () => false)' '() => constructorOf() !== undefined, () => true)'
# ---- the button ----
plant typed_text_replaced "$BUTTON" 'const next = appendSpoken(held.current, phrase, max);' 'const next = appendSpoken("", phrase, max);'
plant second_phrase_over_first "$BUTTON" '    held.current = next;
    onChange(next);' '    onChange(next);'
plant unfitting_words_unsaid "$BUTTON" '      setLeft(phrase);
' ''
plant sound_sentence_hidden "$BUTTON" '      <p className="text-xs text-muted-foreground">{SPEECH_PRIVACY}</p>
' ''
plant dead_button "$BUTTON" '  if (!supported) return null;
' ''
plant listening_unsaid "$BUTTON" 'state === "listening" ? LISTENING_WORDS :' 'state === "listening" ? "" :'
# ---- the three boxes ----
plant review_hears_after_reveal_asked "$REVIEW" ' stop={isSubmitting} />' ' />'
plant review_full_unsaid "$REVIEW" '{boxFullWords(ANSWER_BOX_MAX)}' '{""}'
plant explain_hears_while_sending "$EXPLAIN" ' stop={isPending} />' ' />'
plant explain_hears_into_next_lesson "$EXPLAIN" '<SpeakAnswer key={lessonId} ' '<SpeakAnswer '
plant explain_long_text_sent "$EXPLAIN" ' || over > 0}' '}'
plant explain_box_unlimited "$EXPLAIN" 'max={EXPLANATION_MAX_CHARS}' 'max={100000}'
plant feed_every_card_listens "$FEED" 'stop={!active || phase !== "asking"}' 'stop={phase !== "asking"}'
plant feed_hears_after_reveal_asked "$FEED" 'stop={!active || phase !== "asking"}' 'stop={!active}'
plant feed_answer_not_saved "$FEED" 'answeredText: mine, confidence: sure' 'answeredText: "", confidence: sure'
plant feed_box_open_while_revealing "$FEED" '            disabled={phase !== "asking"}
' ''
plant feed_own_words_not_shown "$FEED" '{mine.trim() ? (' '{false ? ('
plant feed_card_under_arrows "$FEED" ' px-4 pb-[4.5rem] sm:' ' px-4 sm:'
# ---- the header ----
plant microphone_still_off "$HEADERS" 'value: "camera=(), microphone=(self), geolocation=()"' 'value: "camera=(), microphone=(), geolocation=()"'
plant microphone_for_any_site "$HEADERS" 'value: "camera=(), microphone=(self), geolocation=()"' 'value: "camera=(), microphone=*, geolocation=()"'
echo "plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
