import { describe, expect, it } from "vitest";
import type { SpeechVoiceInfo } from "@/lib/reader/narration";
import { playlist } from "../playlist";
import { PITCH, pickVoices, voiceFor } from "../voices";

const voice = (uri: string, lang: string, name = uri): SpeechVoiceInfo => ({ uri, name, lang, local: true });

describe("choosing the voices", () => {
  it("two of the first voice's language with different names", () => {
    expect(pickVoices([voice("1", "en-GB"), voice("2", "fr-FR"), voice("3", "en_US")])).toEqual({ mode: "two", a: "1", b: "3" });
  });
  it("else one: no voice, one voice, another language only, or the same name twice", () => {
    expect(pickVoices([])).toEqual({ mode: "one", a: null });
    expect(pickVoices([voice("1", "en-GB")])).toEqual({ mode: "one", a: "1" });
    expect(pickVoices([voice("1", "en-GB"), voice("2", "fr-FR")])).toEqual({ mode: "one", a: "1" });
    expect(pickVoices([voice("1", "en-GB", "Sam"), voice("2", "en-US", "Sam")])).toEqual({ mode: "one", a: "1" });
  });
  it("two voices speak as they are; one voice speaks higher for one host and lower for the other", () => {
    expect([voiceFor({ mode: "two", a: "x", b: "y" }, "a"), voiceFor({ mode: "two", a: "x", b: "y" }, "b")]).toEqual([{ voiceUri: "x" }, { voiceUri: "y" }]);
    expect([voiceFor({ mode: "one", a: "x" }, "a"), voiceFor({ mode: "one", a: "x" }, "b")]).toEqual([{ voiceUri: "x", pitch: PITCH.a }, { voiceUri: "x", pitch: PITCH.b }]);
    expect(PITCH.a).toBeGreaterThan(PITCH.b);
  });
});

describe("all parts as one text", () => {
  const parts = [
    { title: "First", lines: [{ speaker: "a" as const, text: "Hi there." }, { speaker: "b" as const, text: "Hello." }] },
    { title: "Second?", lines: [{ speaker: "b" as const, text: "Again." }] },
  ];
  it("title, then each line; each part starts at its title; every word knows its speaker", () => {
    const p = playlist(parts, false);
    expect(p.words.words.join(" ")).toBe("First. Hi there. Hello. Second? Again.");
    expect(p.starts).toEqual([0, 4]);
    expect(p.words.words.map((_, i) => p.speakerAt(i))).toEqual(["a", "a", "a", "b", "a", "b"]);
  });
  it("with one voice each line starts with the speaker's name", () => {
    expect(playlist(parts, true).words.words.join(" ")).toBe("First. Alex: Hi there. Sam: Hello. Second? Sam: Again.");
  });
});
