// Which browser voices read the two hosts. Pure.
import type { SpeechVoiceInfo } from "@/lib/reader/narration";
import type { Speaker } from "./script";

export type VoiceChoice = { mode: "two"; a: string; b: string } | { mode: "one"; a: string | null };

/** In one-voice mode the hosts are told apart by pitch (and by their names, spoken at the start of each line). */
export const PITCH: Record<Speaker, number> = { a: 1.15, b: 0.75 };

/** `voices` come sorted with the browser's own language first. Two voices of the same language with different names, else one. */
export function pickVoices(voices: readonly SpeechVoiceInfo[]): VoiceChoice {
  const first = voices[0];
  if (!first) return { mode: "one", a: null };
  const base = (v: SpeechVoiceInfo) => v.lang.toLowerCase().split(/[-_]/)[0];
  const second = voices.find((v) => base(v) === base(first) && v.uri !== first.uri && v.name !== first.name);
  return second ? { mode: "two", a: first.uri, b: second.uri } : { mode: "one", a: first.uri };
}

export const voiceFor = (choice: VoiceChoice, speaker: Speaker): { voiceUri: string | null; pitch?: number } =>
  choice.mode === "two" ? { voiceUri: speaker === "a" ? choice.a : choice.b } : { voiceUri: choice.a, pitch: PITCH[speaker] };
