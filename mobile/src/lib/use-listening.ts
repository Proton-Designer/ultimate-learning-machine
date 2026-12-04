// "Listen" in the reader: the web's narrator (lib/reader/narration.ts) with the phone's voice. While it speaks it moves the place, word by word.
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { phoneVoice } from "@/lib/speech";
import type { DocWords } from "@/lib/reader/doc-words";
import { createNarrator, effectiveSpeechRate, type Narrator } from "@/lib/reader/narration";
import type { ReaderSettings } from "@/lib/reader/types";

export function useListening(words: DocWords, settings: Pick<ReaderSettings, "speechRate" | "wpm">, onWord: (index: number) => void, onPaused: () => void) {
  /** Listening mode: on from the first press until it is switched off; the voice may be paused inside it. */
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const narrator = useRef<Narrator | null>(null);
  const live = useRef({ settings, onWord, onPaused });
  useEffect(() => {
    live.current = { settings, onWord, onPaused };
  });

  useEffect(() => {
    const made = createNarrator({
      backend: phoneVoice(),
      words,
      getSettings: () => ({ rate: effectiveSpeechRate(live.current.settings.speechRate, live.current.settings.wpm), voiceUri: null }),
      onWord: (i) => live.current.onWord(i),
      onFinish: () => {
        setSpeaking(false);
        live.current.onPaused();
      },
      onError: () => {
        setSpeaking(false);
        setFailed(true);
      },
    });
    narrator.current = made;
    return () => {
      made.destroy();
      narrator.current = null;
    };
  }, [words]);

  // a change of speed speaks the current sentence again at the new one
  const rate = effectiveSpeechRate(settings.speechRate, settings.wpm);
  useEffect(() => {
    narrator.current?.restart();
  }, [rate]);

  const speakFrom = (index: number) => {
    const n = narrator.current;
    if (!n) return;
    setFailed(false);
    setListening(true);
    n.start(index);
    setSpeaking(n.speaking);
  };
  const pause = () => {
    narrator.current?.pause();
    setSpeaking(false);
    live.current.onPaused();
  };
  const stop = () => {
    pause();
    setListening(false);
  };

  // leaving the app stops the voice
  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  });
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active" && narrator.current?.speaking) stopRef.current();
    });
    return () => sub.remove();
  }, []);

  return { listening, speaking, failed, speakFrom, pause, stop };
}
