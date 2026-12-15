// Speaking an answer (card F12): the browser's own speech recognition, its limits and its words. Pure; the listening itself is in
// components/shared/use-dictation.ts.

/** Listening ends this long after the last thing heard (or after the microphone opened with nothing heard). */
export const SILENCE_MS = 8_000;
/** The longest one press listens. */
export const MAX_LISTEN_MS = 120_000;
/** A browser that says nothing back after start (for example while its permission question is open) is given this long. */
export const START_MS = 30_000;
/** After "stop", the browser gets this long to hand over the last words; then the microphone is cut. */
export const STOP_GRACE_MS = 4_000;

/** The longest typed or spoken review and feed answer. */
export const ANSWER_BOX_MAX = 20_000;
export const boxFullWords = (max: number) => `The box is full (${max} characters).`;

/** Said beside the button, before and after the first use. */
export const SPEECH_PRIVACY = "Speak uses your browser's own speech recognition. Some browsers send the sound to their maker's servers to turn it into words (Chrome does). ULM doesn't receive or store sound.";
export const LISTENING_WORDS = "Listening. The words go into the box; press again to stop.";
export const FINISHING_WORDS = "Finishing: waiting for the last words.";

export type SpeechProblem = "denied" | "no_microphone" | "network" | "nothing" | "language" | "failed";
export const PROBLEM_WORDS: Record<SpeechProblem, string> = {
  denied: "The microphone or speech recognition wasn't allowed. Your browser's settings for this site decide that. You can type instead.",
  no_microphone: "No working microphone was found. You can type instead.",
  network: "Your browser couldn't reach its speech service. What is in the box stays; you can type instead.",
  nothing: "Nothing was heard.",
  language: "Your browser can't turn spoken English into words. You can type instead.",
  failed: "Listening stopped because of a problem. What is in the box stays.",
};
export const fullWords = (max: number, phrase: string) => `The box holds ${max} characters, so this wasn't added: “${phrase}”`;

/** The browser's error code as one of ours; null for our own stop. */
export function problemOf(code: string, heard: boolean): SpeechProblem | null {
  if (code === "aborted") return null;
  if (code === "no-speech") return heard ? null : "nothing";
  if (code === "not-allowed" || code === "service-not-allowed") return "denied";
  if (code === "audio-capture") return "no_microphone";
  if (code === "network") return "network";
  if (code === "language-not-supported") return "language";
  return "failed";
}

/** The heard words after what is already in the box; null when they don't all fit (nothing is ever cut). */
export function appendSpoken(value: string, phrase: string, max: number): string | null {
  const next = value === "" || /\s$/.test(value) ? `${value}${phrase}` : `${value} ${phrase}`;
  return next.length > max ? null : next;
}

/** Said while voice answers are on: these words reveal the answer (and are not put in the box). */
const REVEAL_COMMAND = /\b(?:show|reveal)\s+(?:me\s+)?(?:the\s+)?answer\b[\s.!?,]*/gi;

/** A heard phrase split into the words for the box and whether it asked to show the answer ("show answer", "reveal the answer"). */
export function revealCommand(phrase: string): { rest: string; reveal: boolean } {
  let reveal = false;
  const rest = phrase
    .replace(REVEAL_COMMAND, () => {
      reveal = true;
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();
  return { rest, reveal };
}
