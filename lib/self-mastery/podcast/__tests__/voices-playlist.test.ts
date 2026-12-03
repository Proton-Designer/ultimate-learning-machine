import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeechVoiceInfo } from "@/lib/reader/narration";
import { watchVoices } from "@/lib/reader/web-speech-backend";
import { playlist } from "../playlist";
import { JOKE_VOICES, PITCH, pickVoices, voiceFor } from "../voices";
import { MAC_VOICES } from "./mac-voices";

const voice = (uri: string, lang: string, name = uri): SpeechVoiceInfo => ({ uri, name, lang, local: true });
const two = (a: string, b: string) => ({ mode: "two", a, b });
afterEach(() => vi.unstubAllGlobals());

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

describe("a second voice that is worth listening to", () => {
  /** The real list, put through the browser adapter as the page does it. */
  function onThisMac(language: string) {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("navigator", { language });
    vi.stubGlobal("SpeechSynthesisUtterance", class {});
    vi.stubGlobal("speechSynthesis", { getVoices: () => MAC_VOICES.map(([name, lang, isDefault]) => ({ voiceURI: name, name, lang, localService: true, default: isDefault === true })) });
    let listed: SpeechVoiceInfo[] = [];
    watchVoices((v) => (listed = v))();
    return pickVoices(listed);
  }
  it.each([
    ["en-US", "Samantha", "Daniel"],
    ["en-GB", "Samantha", "Daniel"],
    ["de-DE", "Anna", "Eddy (German (Germany))"],
    ["fr-FR", "Amélie", "Jacques"],
  ])("this Mac's own list, browser in %s: %s and %s", (language, a, b) => {
    expect(onThisMac(language)).toEqual(two(a, b));
  });
  it("every joke voice of the list is one the app knows, however the list names its accent", () => {
    const jokes = ["Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Good News", "Jester", "Organ", "Superstar", "Trinoids", "Whisper", "Wobble", "Zarvox"];
    expect(MAC_VOICES.map(([name]) => name)).toEqual(expect.arrayContaining(jokes));
    for (const name of jokes) expect(JOKE_VOICES.has(name)).toBe(true);
    expect(pickVoices([voice("1", "en-US", "Zarvox (English (United States))"), voice("2", "en-US", "Nina")])).toEqual({ mode: "one", a: "2" });
  });
  it("only joke voices: the browser is left to choose", () => {
    expect(pickVoices([voice("1", "en-US", "Bells"), voice("2", "en-US", "Boing")])).toEqual({ mode: "one", a: null });
  });
  it("the browser's own default reads first, when it is of that language and not a joke", () => {
    const own = (v: SpeechVoiceInfo): SpeechVoiceInfo => ({ ...v, isDefault: true });
    expect(pickVoices([voice("Ann", "en-US"), own(voice("Zoe", "en-GB"))])).toEqual(two("Zoe", "Ann"));
    expect(pickVoices([voice("Anna", "de-DE"), voice("Petra", "de-DE"), own(voice("Zoe", "en-GB"))])).toEqual(two("Anna", "Petra"));
    expect(pickVoices([voice("Ann", "en-US"), voice("Ben", "en-US"), own(voice("Zarvox", "en-US"))])).toEqual(two("Ann", "Ben"));
  });
  it("second: on the device before the network, then not an old voice, then the same accent", () => {
    const net = (v: SpeechVoiceInfo): SpeechVoiceInfo => ({ ...v, local: false });
    expect(pickVoices([voice("Ann", "en-US"), net(voice("Ben", "en-US")), voice("Fred", "en-GB")])).toEqual(two("Ann", "Fred"));
    expect(pickVoices([voice("Ann", "en-US"), voice("Fred", "en-US"), voice("Cy", "en-GB")])).toEqual(two("Ann", "Cy"));
    expect(pickVoices([voice("Ann", "en-US"), voice("Cy", "en-GB"), voice("Zed", "en_US")])).toEqual(two("Ann", "Zed"));
    expect(pickVoices([voice("Ann", "en-US"), voice("Cy", "en-US"), voice("Zed", "en-US")])).toEqual(two("Ann", "Cy"));
  });
  it("one old voice in two accents is one speaker", () => {
    expect(pickVoices([voice("1", "en-US", "Eddy (English (United States))"), voice("2", "en-GB", "Eddy (English (United Kingdom))")])).toEqual({ mode: "one", a: "1" });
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
