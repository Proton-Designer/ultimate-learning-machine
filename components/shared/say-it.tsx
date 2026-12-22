"use client";

import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { useDictation } from "@/components/shared/use-dictation";
import { appendSpoken, FINISHING_WORDS, fullWords, LISTENING_WORDS, PROBLEM_WORDS, SPEECH_PRIVACY } from "@/lib/client/speech";
import { cn } from "@/lib/utils";

/** "Say it instead": the browser's own speech recognition puts the words after what is in the box. Nothing at all where the browser can't. */
export function SayIt({ value, onChange, stop, max, testId }: { value: string; onChange: (next: string) => void; stop: boolean; max: number; testId?: string }) {
  const held = useRef(value);
  useEffect(() => {
    held.current = value;
  }, [value]);
  const [left, setLeft] = useState<string | null>(null);
  const { supported, state, problem, toggle } = useDictation((phrase) => {
    const next = appendSpoken(held.current, phrase, max);
    if (next === null) {
      setLeft(phrase);
      return false;
    }
    held.current = next;
    onChange(next);
    return true;
  }, stop);
  if (!supported) return null;
  const words = state === "listening" ? LISTENING_WORDS : state === "finishing" ? FINISHING_WORDS : left !== null ? fullWords(max, left) : problem ? PROBLEM_WORDS[problem] : "";
  return (
    <div className="flex flex-col items-start gap-1" data-testid={testId}>
      <button
        type="button"
        aria-pressed={state !== "off"}
        disabled={stop || state === "finishing"}
        onClick={() => {
          setLeft(null);
          toggle();
        }}
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-xl border border-input px-4 text-sm disabled:opacity-50",
          state === "off" ? "text-muted-foreground hover:text-foreground" : "bg-destructive/10 text-destructive",
        )}
      >
        <Mic className="size-4" aria-hidden />
        {state === "off" ? "Say it instead" : state === "listening" ? "Stop listening" : "Finishing…"}
      </button>
      <p className="text-xs text-muted-foreground">{SPEECH_PRIVACY}</p>
      <p role="status" className="text-sm empty:hidden">
        {words}
      </p>
    </div>
  );
}
