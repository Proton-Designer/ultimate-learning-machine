"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createNarrator } from "@/lib/reader/narration";
import { createWebSpeechBackend, isSpeechSupported } from "@/lib/reader/web-speech-backend";
import { lessonSlide } from "@/lib/self-mastery/feed/slide";
import type { FeedItem } from "@/lib/self-mastery/feed/build-feed";

export { SAY_QUOTE, SAY_EXAMPLE } from "@/lib/self-mastery/feed/slide";

/** After a move the card is given this long to arrive before it is read. */
export const AUTO_SETTLE_MS = 500;

export type AutoState = "off" | "on" | "paused" | "question" | "end" | "voice";

/** What the feed says under auto-advance; nothing before it has been used. */
export const AUTO_WORDS: Record<AutoState, string | null> = {
  off: null,
  on: "Reading each idea aloud, then moving on. A touch, key or swipe pauses it. A locked phone may stop the browser voice.",
  paused: "Auto-advance paused.",
  question: "Auto-advance stopped at a question. It waits for you.",
  end: "That was the last card.",
  voice: "The browser's voice stopped, so auto-advance is off.",
};

const never = () => () => {};

/**
 * The feed's auto-advance: the idea on screen is read by the browser's own voice and, when the voice ends, the feed moves on. It starts off, is never on by
 * itself, stops at a question and at the last card, and any touch, key or swipe pauses it (the screen calls `takeOver`).
 */
export function useAutoAdvance(items: FeedItem[], index: number, goTo: (next: number) => void) {
  // false on the server and in browsers with no voice: the switch is then not offered
  const supported = useSyncExternalStore(never, isSpeechSupported, () => false);
  const [state, setState] = useState<AutoState>("off");
  /** True from the press that switched it on until the first card is spoken: that one is spoken at once (some phones only allow a voice started by a press). */
  const pressed = useRef(false);
  /** The word the voice is on, in the card being read (lessonSlide's word list): the screen lights the sentence that holds it. Null while nothing is read. */
  const [spoken, setSpoken] = useState<{ index: number; word: number } | null>(null);

  useEffect(() => {
    if (state !== "on") return;
    const item = items[index];
    const backend = createWebSpeechBackend();
    if (!backend || item?.kind !== "lesson") return;
    const { words } = lessonSlide(item);
    const narrator = createNarrator({
      backend,
      words,
      getSettings: () => ({ rate: 1, voiceUri: null }),
      onWord: (word) => setSpoken({ index, word }),
      onFinish: () => {
        const next = items[index + 1];
        if (!next) return setState("end");
        goTo(index + 1);
        if (next.kind === "quiz") setState("question");
      },
      onError: () => setState("voice"),
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (pressed.current) {
      pressed.current = false;
      narrator.start(0);
    } else timer = setTimeout(() => narrator.start(0), AUTO_SETTLE_MS);
    return () => {
      clearTimeout(timer);
      narrator.destroy();
      setSpoken(null);
    };
  }, [state, index, items, goTo]);

  const toggle = () => {
    if (state === "on") return setState("paused");
    if (items[index]?.kind !== "lesson") return setState("question");
    pressed.current = true;
    setState("on");
  };

  const takeOver = useCallback(() => setState((s) => (s === "on" ? "paused" : s)), []);

  /** The word being read on card `index`, or null: only while auto-advance is on. */
  const wordOn = (at: number): number | null => (state === "on" && spoken?.index === at ? spoken.word : null);

  return { supported, on: state === "on", words: AUTO_WORDS[state], toggle, takeOver, wordOn };
}
