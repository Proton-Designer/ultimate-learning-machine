"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MAX_LISTEN_MS, problemOf, SILENCE_MS, START_MS, STOP_GRACE_MS, type SpeechProblem } from "@/lib/client/speech";

/**
 * Listening with the browser's own speech recognition (Web Speech API; webkit-prefixed and not in TypeScript's DOM library, so the narrow slice used here
 * is written down below). ULM never receives sound.
 *
 * The microphone starts only on a press. It stops on a second press, after silence, after the longest listening time, when the page is hidden, when the
 * caller says so (`stop`), and when the screen part holding it goes away. `state` is "off" only when nothing is listening.
 */
type Result = { isFinal: boolean; [j: number]: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onaudiostart: (() => void) | null;
  onresult: ((event: { resultIndex: number; results: { length: number; [i: number]: Result } }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type Ctor = new () => Recognition;

function constructorOf(): Ctor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export type ListenState = "off" | "listening" | "finishing";

interface Session {
  recognition: Recognition;
  heard: boolean;
  error: string | null;
  taken: Set<number>;
  stopping: boolean;
  silence?: ReturnType<typeof setTimeout>;
  longest?: ReturnType<typeof setTimeout>;
  grace?: ReturnType<typeof setTimeout>;
}

/** Only one box on a page listens at a time: starting another cuts the first. */
let cutOther: (() => void) | null = null;

const never = () => () => {};

/** Whether this browser can listen at all (false on the server and in the first paint). */
export function useDictationSupported(): boolean {
  return useSyncExternalStore(never, () => constructorOf() !== undefined, () => false);
}

/**
 * `onPhrase` gets each finished phrase; returning false (it could not be taken) ends the listening at once. `stop`: while true nothing listens.
 */
export function useDictation(onPhrase: (phrase: string) => boolean, stop = false) {
  // false on the server and in the first paint, so the server's page and the browser's agree
  const supported = useSyncExternalStore(never, () => constructorOf() !== undefined, () => false);
  const [state, setState] = useState<ListenState>("off");
  const [problem, setProblem] = useState<SpeechProblem | null>(null);
  const current = useRef<Session | null>(null);
  const phrase = useRef(onPhrase);
  useEffect(() => {
    phrase.current = onPhrase;
  });

  const clear = (s: Session) => {
    clearTimeout(s.silence);
    clearTimeout(s.longest);
    clearTimeout(s.grace);
  };

  /** Cuts the microphone now; anything the browser still sends afterwards is ignored. */
  const cut = useCallback(() => {
    const s = current.current;
    if (!s) return;
    current.current = null;
    clear(s);
    try {
      s.recognition.abort();
    } catch {
      // already stopped
    }
    setState("off");
  }, []);

  /** The browser ended this listening (or we gave up waiting for it): say why, if there is something to say. */
  const ended = useCallback((s: Session) => {
    if (current.current !== s) return;
    current.current = null;
    clear(s);
    setState("off");
    setProblem(s.error ? problemOf(s.error, s.heard) : s.heard ? null : "nothing");
  }, []);

  /** Ends listening but takes the words still on their way. */
  const finish = useCallback(
    (s: Session) => {
      if (current.current !== s || s.stopping) return;
      s.stopping = true;
      clearTimeout(s.silence);
      clearTimeout(s.longest);
      setState("finishing");
      s.grace = setTimeout(() => {
        try {
          s.recognition.abort();
        } catch {
          // already stopped
        }
        ended(s);
      }, STOP_GRACE_MS);
      try {
        s.recognition.stop();
      } catch {
        ended(s);
      }
    },
    [ended],
  );

  const start = useCallback(() => {
    const Recognizer = constructorOf();
    if (!Recognizer || current.current) return;
    cutOther?.();
    setProblem(null);
    let s: Session;
    try {
      const recognition = new Recognizer();
      s = { recognition, heard: false, error: null, taken: new Set(), stopping: false };
      const quiet = (ms: number) => {
        if (s.stopping) return;
        clearTimeout(s.silence);
        s.silence = setTimeout(() => finish(s), ms);
      };
      recognition.lang = "en-US";
      recognition.continuous = true;
      // words still being worked out are never put in the box; they only show that somebody is speaking
      recognition.interimResults = true;
      recognition.onaudiostart = () => current.current === s && quiet(SILENCE_MS);
      recognition.onresult = (event) => {
        if (current.current !== s) return;
        quiet(SILENCE_MS);
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result?.isFinal || s.taken.has(i)) continue;
          s.taken.add(i);
          const text = result[0]?.transcript.trim();
          if (!text) continue;
          s.heard = true;
          if (!phrase.current(text)) {
            cut();
            return;
          }
        }
      };
      recognition.onerror = (event) => {
        if (current.current === s) s.error = event.error;
      };
      recognition.onend = () => ended(s);
      current.current = s;
      cutOther = cut;
      setState("listening");
      s.longest = setTimeout(() => finish(s), MAX_LISTEN_MS);
      quiet(START_MS);
      recognition.start();
    } catch {
      cut();
      setProblem("failed");
    }
  }, [cut, ended, finish]);

  const toggle = useCallback(() => {
    if (current.current) finish(current.current);
    else if (!stop) start();
  }, [finish, start, stop]);

  useEffect(() => {
    if (stop) cut();
  }, [stop, cut]);

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") cut();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", cut);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cut);
      cut();
    };
  }, [cut]);

  return { supported, state, problem, toggle };
}
