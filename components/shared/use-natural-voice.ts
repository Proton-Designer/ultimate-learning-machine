"use client";

import { useEffect, useState } from "react";

/**
 * Whether to try the natural (OpenAI) voice: true only once ULM has said this person has an OpenAI key saved (GET /api/tts).
 * Asked once and shared by every player for ASK_AGAIN_MS; a player opened later starts with the last answer and asks again. Until the answer comes, and on any problem, the answer is false
 * and the device's voice reads: nothing is ever spent on a guess.
 */
let asked: Promise<boolean> | null = null;
/** The answer once it came, so a player that appears later starts with it at once. */
let answer: boolean | null = null;

let askedAt = 0;
/** A key added in Settings counts on the next player opened after this long, without a page reload. */
const ASK_AGAIN_MS = 30_000;

function ask(): Promise<boolean> {
  if (asked && Date.now() - askedAt > ASK_AGAIN_MS) asked = null;
  if (!asked) askedAt = Date.now();
  asked ??= Promise.resolve()
    .then(() => fetch("/api/tts", { method: "GET", headers: { Accept: "application/json" } }))
    .then(async (res) => (res.ok ? ((await res.json()) as { natural?: unknown }).natural === true : false))
    .catch(() => false)
    .then((yes) => {
      answer = yes;
      return yes;
    });
  return asked;
}

/** Tests: forget the answer. */
export function resetNaturalVoiceAnswer(): void {
  asked = null;
  answer = null;
}

/** null until ULM has answered (then nothing is said about voices yet); the device's voice reads meanwhile. */
export function useNaturalVoice(): boolean | null {
  const [natural, setNatural] = useState<boolean | null>(() => answer);
  useEffect(() => {
    let live = true;
    void ask().then((yes) => {
      if (live) setNatural(yes);
    });
    return () => {
      live = false;
    };
  }, []);
  return natural;
}
