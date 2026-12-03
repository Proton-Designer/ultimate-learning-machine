// The reader's narrator with two speakers: it asks for the voice of the piece it is about to say, and the browser gets the pitch.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNarrator, type SpeakHandlers } from "@/lib/reader/narration";
import { createWebSpeechBackend } from "@/lib/reader/web-speech-backend";
import { playlist } from "../playlist";
import { voiceFor } from "../voices";

afterEach(() => vi.unstubAllGlobals());

describe("a voice per line", () => {
  it("each line is spoken on its own, with its speaker's voice and pitch", () => {
    const parts = [{ title: "T", lines: [{ speaker: "a" as const, text: "one two" }, { speaker: "b" as const, text: "three four" }] }];
    const { words, speakerAt } = playlist(parts, false);
    const said: [string, unknown][] = [];
    let handlers: SpeakHandlers | null = null;
    const narrator = createNarrator({
      backend: { speak: (text, opts, h) => void (said.push([text, opts]), (handlers = h)), cancel: () => {} },
      words,
      scheduler: { setTimeout: () => 0, clearTimeout: () => {}, now: () => 0 },
      getSettings: (word) => ({ rate: 1, ...voiceFor({ mode: "one", a: "v" }, speakerAt(word)) }),
      onWord: () => {},
      onFinish: () => {},
    });
    narrator.start(0);
    handlers!.onEnd();
    handlers!.onEnd();
    expect(said).toEqual([
      ["T.", { rate: 1, voiceUri: "v", pitch: 1.15 }],
      ["one two", { rate: 1, voiceUri: "v", pitch: 1.15 }],
      ["three four", { rate: 1, voiceUri: "v", pitch: 0.75 }],
    ]);
  });
  it("the browser is given the voice and the pitch, and no pitch when none is asked", () => {
    const spoken: { pitch?: number; voice?: unknown }[] = [];
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("speechSynthesis", { speak: (u: { pitch?: number }) => spoken.push(u), cancel: () => {}, getVoices: () => [{ voiceURI: "x", lang: "en-GB" }] });
    vi.stubGlobal("SpeechSynthesisUtterance", class { rate = 1; constructor(public text: string) {} });
    const backend = createWebSpeechBackend()!;
    const none = { onBoundary: () => {}, onEnd: () => {}, onError: () => {} };
    backend.speak("a", { rate: 1, voiceUri: "x", pitch: 0.75 }, none);
    backend.speak("b", { rate: 1, voiceUri: null }, none);
    expect([spoken[0]!.pitch, (spoken[0]!.voice as { voiceURI: string }).voiceURI]).toEqual([0.75, "x"]);
    expect("pitch" in spoken[1]!).toBe(false);
  });
});
