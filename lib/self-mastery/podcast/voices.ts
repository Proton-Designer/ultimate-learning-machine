// Which browser voices read the two hosts. Pure.
import type { SpeechVoiceInfo } from "@/lib/reader/narration";
import type { Speaker } from "./script";

export type VoiceChoice = { mode: "two"; a: string; b: string } | { mode: "one"; a: string | null };

/** In one-voice mode the hosts are told apart by pitch (and by their names, spoken at the start of each line). */
export const PITCH: Record<Speaker, number> = { a: 1.15, b: 0.75 };

/** Apple's joke voices (singing, bells, robots, whispering): never chosen for the hosts. By their English names, as this Mac's browser lists them. */
export const JOKE_VOICES = new Set(["Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Deranged", "Good News", "Hysterical", "Jester", "Organ", "Pipe Organ", "Superstar", "Trinoids", "Whisper", "Wobble", "Zarvox"]);
/** Apple's old, mechanical or character voices: understandable, so used only when there is no other second voice. Each exists once per language under one name. */
export const OLD_VOICES = new Set(["Eddy", "Flo", "Fred", "Grandma", "Grandpa", "Junior", "Kathy", "Ralph", "Reed", "Rocko", "Sandy", "Shelley"]);

/** "Eddy (English (United States))" is Eddy. */
const bare = (name: string) => name.replace(/\s*\(.*$/, "");
const tag = (v: SpeechVoiceInfo) => v.lang.toLowerCase().replace("_", "-");
const base = (v: SpeechVoiceInfo) => tag(v).split("-")[0];
const isOld = (v: SpeechVoiceInfo) => OLD_VOICES.has(bare(v.name));
/** The same speaker under two entries: the same name, or one old voice in two accents. */
const speaker = (v: SpeechVoiceInfo) => (isOld(v) ? bare(v.name) : v.name);

/**
 * `voices` come sorted with the browser's own language first, then voices on the device, then by name. The first host gets the browser's own default voice when it
 * is of that language, else the first usable one; the second gets another voice of the first one's language: on the device before network, then not an old one,
 * then the same accent. Joke voices are never used. Without a second voice, one voice reads both; `null` leaves the choice to the browser.
 */
export function pickVoices(voices: readonly SpeechVoiceInfo[]): VoiceChoice {
  const usable = voices.filter((v) => !JOKE_VOICES.has(bare(v.name)));
  const top = usable[0];
  if (!top) return { mode: "one", a: null };
  const first = usable.find((v) => v.isDefault && base(v) === base(top)) ?? top;
  const worse = (v: SpeechVoiceInfo) => (v.local ? 0 : 4) + (isOld(v) ? 2 : 0) + (tag(v) === tag(first) ? 0 : 1);
  // a stable sort: equals stay as they came
  const second = usable.filter((v) => base(v) === base(first) && v.uri !== first.uri && speaker(v) !== speaker(first)).sort((x, y) => worse(x) - worse(y))[0];
  return second ? { mode: "two", a: first.uri, b: second.uri } : { mode: "one", a: first.uri };
}

export const voiceFor = (choice: VoiceChoice, speaker: Speaker): { voiceUri: string | null; pitch?: number } =>
  choice.mode === "two" ? { voiceUri: speaker === "a" ? choice.a : choice.b } : { voiceUri: choice.a, pitch: PITCH[speaker] };
