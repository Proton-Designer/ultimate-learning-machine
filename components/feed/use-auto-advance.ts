"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createNarrator } from "@/lib/reader/narration";
import { createWebSpeechBackend, isSpeechSupported } from "@/lib/reader/web-speech-backend";
import { playlist } from "@/lib/self-mastery/stories/playlist";
import type { FeedItem } from "@/lib/self-mastery/feed/build-feed";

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

/** Said before the words that are not the idea's own, so a listener can tell the book's from the AI's. */
export const SAY_QUOTE = "From the book.";
export const SAY_EXAMPLE = "An example written by your AI.";
const cued = (cue: string, words: string | undefined) => (words ? [cue, words] : []);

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

  useEffect(() => {
    if (state !== "on") return;
    const item = items[index];
    const backend = createWebSpeechBackend();
    if (!backend || item?.kind !== "lesson") return;
    const { words } = playlist([{ title: item.title, story: [item.idea, item.why, item.action, ...cued(SAY_QUOTE, item.quote), ...cued(SAY_EXAMPLE, item.example)].filter(Boolean).join("\n") }]);
    const narrator = createNarrator({
      backend,
      words,
      getSettings: () => ({ rate: 1, voiceUri: null }),
      onWord: () => {},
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
    };
  }, [state, index, items, goTo]);

  const toggle = () => {
    if (state === "on") return setState("paused");
    if (items[index]?.kind !== "lesson") return setState("question");
    pressed.current = true;
    setState("on");
  };

  const takeOver = useCallback(() => setState((s) => (s === "on" ? "paused" : s)), []);

  return { supported, on: state === "on", words: AUTO_WORDS[state], toggle, takeOver };
}
