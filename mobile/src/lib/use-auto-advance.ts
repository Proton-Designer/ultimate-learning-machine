// The web's auto-advance (components/self-mastery feed, use-auto-advance.ts) with the phone's voice: the idea on screen is read aloud and, when the voice
// ends, the feed moves on. It starts off, is never on by itself, stops at a question and at the last card, and a touch or leaving the screen pauses it.
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import type { FeedItem } from "@/data/feed";
import { AUTO_SETTLE_MS, AUTO_WORDS, spokenCard, type AutoState } from "@/data/words";
import { phoneVoice } from "@/lib/speech";
import { createNarrator } from "@/lib/reader/narration";
import { playlist } from "@/lib/self-mastery/stories/playlist";

export function useAutoAdvance(items: FeedItem[], index: number, goTo: (next: number) => void) {
  const [state, setState] = useState<AutoState>("off");
  /** True from the press that switched it on until the first card is spoken: that one is spoken at once. */
  const pressed = useRef(false);
  // the feed's goTo changes as cards are measured; that must not restart the voice
  const go = useRef(goTo);
  useEffect(() => {
    go.current = goTo;
  });

  useEffect(() => {
    if (state !== "on") return;
    const item = items[index];
    if (item?.kind !== "lesson") return;
    const narrator = createNarrator({
      backend: phoneVoice(),
      words: playlist([spokenCard(item)]).words,
      getSettings: () => ({ rate: 1, voiceUri: null }),
      onWord: () => {},
      onFinish: () => {
        const next = items[index + 1];
        if (!next) return setState("end");
        go.current(index + 1);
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
  }, [state, index, items]);

  const takeOver = useCallback(() => setState((s) => (s === "on" ? "paused" : s)), []);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") takeOver();
    });
    return () => sub.remove();
  }, [takeOver]);

  const toggle = () => {
    if (state === "on") return setState("paused");
    if (items[index]?.kind !== "lesson") return setState("question");
    pressed.current = true;
    setState("on");
  };

  return { on: state === "on", words: AUTO_WORDS[state], toggle, takeOver };
}
