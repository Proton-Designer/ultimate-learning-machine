"use client";

import { useEffect, useRef } from "react";

/**
 * Lock-screen and headphone buttons for something the browser's voice reads aloud (card F23). A voice alone gives a phone nothing to control, so a silent sound
 * plays while it speaks; where the browser has no such controls, or refuses the sound, nothing happens and the reading goes on.
 */
export interface LockScreen {
  speaking: boolean;
  title: string;
  album: string;
  onPlay: () => void;
  onPause: () => void;
  /** null: there is none to go to. */
  onNext: (() => void) | null;
  onPrevious: (() => void) | null;
}

/** Ten seconds of silence as a sound file: shorter sounds get no lock-screen controls in Chrome. */
export function silence(seconds = 10, rate = 8000): Blob {
  const n = seconds * rate;
  const buffer = new ArrayBuffer(44 + n);
  const v = new DataView(buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // uncompressed
  v.setUint16(22, 1, true); // one channel
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true); // 8 bits: silence is 128
  text(36, "data");
  v.setUint32(40, n, true);
  new Uint8Array(buffer, 44).fill(128);
  return new Blob([buffer], { type: "audio/wav" });
}

const ACTIONS = ["play", "pause", "nexttrack", "previoustrack"] as const;

export function useLockScreen(now: LockScreen) {
  const live = useRef(now);
  useEffect(() => {
    live.current = now;
  });
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  const { speaking, title, album } = now;
  const hasNext = now.onNext !== null;
  const hasPrevious = now.onPrevious !== null;

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    if (speaking) {
      if (!audio.current) {
        url.current = URL.createObjectURL(silence());
        audio.current = new Audio(url.current);
        audio.current.loop = true;
      }
      // refused (no press yet, no sound device): the reading goes on without the buttons
      audio.current.play()?.catch(() => {});
    } else audio.current?.pause();
    if (audio.current) session.playbackState = speaking ? "playing" : "paused";
  }, [speaking]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    if (typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata({ title, artist: "ULM", album });
    const set = (action: (typeof ACTIONS)[number], run: (() => void) | null) => {
      try {
        session.setActionHandler(action, run);
      } catch {
        // this browser doesn't know the button
      }
    };
    set("play", () => live.current.onPlay());
    set("pause", () => live.current.onPause());
    set("nexttrack", hasNext ? () => live.current.onNext?.() : null);
    set("previoustrack", hasPrevious ? () => live.current.onPrevious?.() : null);
    return () => ACTIONS.forEach((a) => set(a, null));
  }, [title, album, hasNext, hasPrevious]);

  // leaving the page ends it: no silent sound and no buttons stay behind
  useEffect(
    () => () => {
      audio.current?.pause();
      audio.current = null;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
      if ("mediaSession" in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = "none";
      }
    },
    [],
  );
}
