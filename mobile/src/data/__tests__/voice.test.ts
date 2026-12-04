// Read aloud: the web's narrator over the phone's voice, and the words a feed idea is read with.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { phoneVoice } from "@/lib/speech";
import { createNarrator } from "@/lib/reader/narration";
import { playlist } from "@/lib/self-mastery/stories/playlist";
import { SAY_EXAMPLE, SAY_QUOTE, spokenCard } from "../words";

type Options = { rate: number; onDone: () => void; onError: (e: Error) => void; onBoundary: (e: unknown) => void };
const spoken: { text: string; options: Options }[] = [];
const stop = vi.fn();
vi.mock("expo-speech", () => ({ speak: (text: string, options: Options) => spoken.push({ text, options }), stop: () => stop() }));

beforeEach(() => {
  spoken.length = 0;
  stop.mockClear();
});

const idea = { title: "Space it out", idea: "Review later.", why: "Forgetting makes recall work.", action: "Book a day.", quote: "Little and often.", example: "A list on Friday." };

describe("a feed idea read aloud", () => {
  it("is read in the web's order, with the book's and the AI's words announced", () => {
    expect(spokenCard(idea)).toEqual({ title: "Space it out", story: ["Review later.", "Forgetting makes recall work.", "Book a day.", SAY_QUOTE, "Little and often.", SAY_EXAMPLE, "A list on Friday."].join("\n") });
    expect(spokenCard({ title: "Short" }).story).toBe("");
  });
  it("is spoken piece by piece to the end, then the narrator says it finished", () => {
    const finished = vi.fn();
    const narrator = createNarrator({ backend: phoneVoice(), words: playlist([spokenCard(idea)]).words, getSettings: () => ({ rate: 1, voiceUri: null }), onWord: () => {}, onFinish: finished });
    narrator.start(0);
    for (let i = 0; i < spoken.length && i < 40; i++) spoken[i]!.options.onDone();
    expect(spoken.map((s) => s.text).join(" ")).toBe("Space it out. Review later. Forgetting makes recall work. Book a day. From the book. Little and often. An example written by your AI. A list on Friday.");
    expect(finished).toHaveBeenCalledTimes(1);
  });
});

describe("the phone's voice", () => {
  const handlers = () => ({ onBoundary: vi.fn(), onEnd: vi.fn(), onError: vi.fn() });
  it("keeps the speed within what voices manage", () => {
    phoneVoice().speak("a", { rate: 9, voiceUri: null }, handlers());
    expect(spoken[0]!.options.rate).toBe(2.5);
  });
  it("passes on which word is said, ignoring sentence marks, and a failure", () => {
    const h = handlers();
    phoneVoice().speak("one two", { rate: 1, voiceUri: null }, h);
    spoken[0]!.options.onBoundary({ charIndex: 4, charLength: 3 });
    spoken[0]!.options.onBoundary({ charIndex: 0, name: "sentence" });
    spoken[0]!.options.onError(new Error("boom"));
    expect(h.onBoundary.mock.calls).toEqual([[4]]);
    expect(h.onError).toHaveBeenCalledWith("boom");
  });
  it("stops the phone speaking when cancelled", () => {
    phoneVoice().cancel();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
