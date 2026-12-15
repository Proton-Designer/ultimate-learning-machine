"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DocWords } from "@/lib/reader/doc-words";
import { createNarrator, type Narrator, type SpeechVoiceInfo } from "@/lib/reader/narration";
import { createWebSpeechBackend, isSpeechSupported, watchVoices } from "@/lib/reader/web-speech-backend";
import { createNaturalVoiceBackend, naturalVoiceAvailable, type FallbackReason } from "@/lib/reader/natural-voice-backend";

export interface NarrationControls {
  /** False until the browser has been asked (on the server and while mounting): `supported` says nothing yet. */
  known: boolean;
  /** False on the server, while mounting, and in browsers without the Web Speech API. */
  supported: boolean;
  voices: SpeechVoiceInfo[];
  speaking: boolean;
  error: string | null;
  start(wordIndex: number): void;
  /** Stops speaking and returns the word it stopped at. */
  pause(): number;
  /** Re-speak from the current word with the latest rate/voice (no-op when idle). */
  restart(): void;
  /** Only with `natural`: why the device's voice reads instead of the natural one (null while the natural one works or wasn't tried). */
  fallback: FallbackReason | null;
}

/** Browser wiring for the narrator. Settings and callbacks are read through refs so one narrator lives per document. */
export function useNarration(opts: {
  words: DocWords;
  rate: number;
  voiceUri: string | null;
  /** A voice (and pitch) of its own for the text that starts at `word`, in place of `voiceUri`: used where two people speak. */
  voiceFor?: (word: number) => { voiceUri: string | null; pitch?: number; ttsVoice?: string };
  /** Try the natural OpenAI voice (the person's own key, /api/tts) first; the device's voice reads if that doesn't work. */
  natural?: boolean;
  onWord: (index: number) => void;
  onFinish: () => void;
}): NarrationControls {
  const { words } = opts;
  /** null = the browser has not been asked yet. */
  const [support, setSupport] = useState<boolean | null>(null);
  const [voices, setVoices] = useState<SpeechVoiceInfo[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState<FallbackReason | null>(null);
  const natural = opts.natural === true;
  const narratorRef = useRef<Narrator | null>(null);
  const live = useRef(opts);
  useEffect(() => {
    live.current = opts;
  });

  useEffect(() => {
    const can = isSpeechSupported();
    // Feature detection has to wait for mount: the server render cannot know the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupport(can || (natural && naturalVoiceAvailable()));
    if (can) return watchVoices(setVoices);
  }, [natural]);

  useEffect(() => {
    const device = createWebSpeechBackend();
    const backend = natural && naturalVoiceAvailable() ? createNaturalVoiceBackend({ fallback: device, onFallback: setFallback }) : device;
    if (!backend) return;
    const narrator = createNarrator({
      backend,
      words,
      getSettings: (word) => ({ rate: live.current.rate, ...(live.current.voiceFor?.(word) ?? { voiceUri: live.current.voiceUri }) }),
      onWord: (i) => live.current.onWord(i),
      onFinish: () => {
        setSpeaking(false);
        live.current.onFinish();
      },
      onError: (code) => {
        setSpeaking(false);
        setError(code);
      },
    });
    narratorRef.current = narrator;
    return () => {
      narrator.destroy();
      narratorRef.current = null;
    };
  }, [words, natural]);

  const start = useCallback((i: number) => {
    const n = narratorRef.current;
    if (!n) return;
    setError(null);
    n.start(i);
    setSpeaking(n.speaking);
  }, []);
  const pause = useCallback(() => {
    const n = narratorRef.current;
    if (!n) return 0;
    const w = n.pause();
    setSpeaking(false);
    return w;
  }, []);
  const restart = useCallback(() => narratorRef.current?.restart(), []);

  return { known: support !== null, supported: support === true, voices, speaking, error, start, pause, restart, fallback };
}
