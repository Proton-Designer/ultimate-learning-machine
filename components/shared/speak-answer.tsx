"use client";

import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { appendSpoken, FINISHING_WORDS, fullWords, LISTENING_WORDS, PROBLEM_WORDS, revealCommand, SPEECH_PRIVACY, type SpeechProblem } from "@/lib/client/speech";
import { cn } from "@/lib/utils";
import { useDictation } from "./use-dictation";

/**
 * The "Speak" button beside an answer box (card F12). Heard words go after what is in the box, which stays an ordinary box: nothing is sent or graded
 * here. Where the browser cannot do it, nothing is shown at all. `stop` cuts the microphone (the card is being left or its answer asked for).
 *
 * Voice answers (review session): `autoStart` starts listening as soon as it appears (one switch for the whole session, no tap per
 * card); `onReveal` makes "show answer" a spoken command; `onProblem` hears why listening stopped (for example a refused microphone).
 */
export function SpeakAnswer({
  value,
  onChange,
  max,
  stop = false,
  autoStart = false,
  onReveal,
  onProblem,
}: {
  value: string;
  onChange: (next: string) => void;
  max: number;
  stop?: boolean;
  autoStart?: boolean;
  /** Gets the box as it stands with the last words in it. */
  onReveal?: (text: string) => void;
  onProblem?: (problem: SpeechProblem) => void;
}) {
  const held = useRef(value);
  useEffect(() => {
    held.current = value;
  }, [value]);
  /** The phrase that did not fit, until the next press. */
  const [left, setLeft] = useState<string | null>(null);
  const { supported, state, problem, toggle } = useDictation((heardPhrase) => {
    let phrase = heardPhrase;
    let reveal = false;
    if (onReveal) {
      const split = revealCommand(heardPhrase);
      phrase = split.rest;
      reveal = split.reveal;
    }
    if (phrase === "") {
      if (reveal) onReveal?.(held.current);
      return true;
    }
    const next = appendSpoken(held.current, phrase, max);
    if (next === null) {
      setLeft(phrase);
      return false;
    }
    // two phrases can arrive before the box has drawn the first
    held.current = next;
    onChange(next);
    if (reveal) onReveal?.(next);
    return true;
  }, stop);
  const started = useRef(false);
  useEffect(() => {
    if (!autoStart || !supported || stop || started.current) return;
    started.current = true;
    toggle();
  }, [autoStart, supported, stop, toggle]);
  const told = useRef(onProblem);
  useEffect(() => {
    told.current = onProblem;
  });
  useEffect(() => {
    if (problem) told.current?.(problem);
  }, [problem]);
  if (!supported) return null;
  const words = state === "listening" ? LISTENING_WORDS : state === "finishing" ? FINISHING_WORDS : left !== null ? fullWords(max, left) : problem ? PROBLEM_WORDS[problem] : "";
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1 text-left [overflow-wrap:anywhere]" data-testid="speak">
      <button
        type="button"
        aria-pressed={state !== "off"}
        disabled={stop || state === "finishing"}
        onClick={() => {
          setLeft(null);
          toggle();
        }}
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-md border border-input px-4 text-sm disabled:opacity-50",
          state === "off" ? "text-muted-foreground hover:text-foreground" : "bg-destructive/10 text-destructive",
        )}
      >
        <Mic className="size-4" aria-hidden />
        {state === "off" ? "Speak" : state === "listening" ? "Stop listening" : "Finishing…"}
      </button>
      <p className="text-xs text-muted-foreground">{SPEECH_PRIVACY}</p>
      <p role="status" className="text-sm empty:hidden" data-testid="speak-status">
        {words}
      </p>
    </div>
  );
}
