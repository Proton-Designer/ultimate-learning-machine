import { buildDocWords, type DocWords } from "@/lib/reader/doc-words";
import { endsSentence } from "@/lib/reader/rsvp";
import type { FeedLesson } from "./build-feed";

/** Said before the words that are not the idea's own, so a listener can tell the book's from the AI's. */
export const SAY_QUOTE = "From the book.";
export const SAY_EXAMPLE = "An example written by your AI.";

export type SlidePart = "title" | "idea" | "why" | "action" | "quoteCue" | "quote" | "exampleCue" | "example";

/** One sentence of a slide: its words (the shared reader tokenizer's), and where they sit in the spoken text. */
export interface SlideSentence {
  start: number;
  end: number;
  text: string;
}

export interface LessonSlide {
  /** The text the browser voice reads (the reader's narrator speaks it sentence by sentence). */
  words: DocWords;
  /** Each part shown or said, in order, cut into sentences. A part with no words is left out. */
  parts: { part: SlidePart; sentences: SlideSentence[] }[];
}

/**
 * One idea card as a "slide": the parts in the order they are read aloud (title, idea, why, what to do, then the book's quote and the AI's example, each
 * after its cue), cut into sentences with the same tokenizer the narrator uses. The screen shows the same sentences, so the sentence being read can be
 * lit by the narrator's word index alone. Pure: no browser, no database.
 */
export function lessonSlide(lesson: Pick<FeedLesson, "title"> & Partial<Pick<FeedLesson, "idea" | "why" | "action" | "quote" | "example">>): LessonSlide {
  const title = /[.!?]["”'’)]*$/.test(lesson.title) ? lesson.title : `${lesson.title}.`;
  const wanted: [SlidePart, string | null | undefined][] = [
    ["title", title],
    ["idea", lesson.idea],
    ["why", lesson.why],
    ["action", lesson.action],
    ["quoteCue", lesson.quote ? SAY_QUOTE : null],
    ["quote", lesson.quote],
    ["exampleCue", lesson.example ? SAY_EXAMPLE : null],
    ["example", lesson.example],
  ];
  const present = wanted.filter((p): p is [SlidePart, string] => typeof p[1] === "string" && p[1].trim() !== "");
  const words = buildDocWords({ blocks: present.map(([, text]) => ({ kind: "p" as const, text, firstWord: 0 })) });
  const parts: LessonSlide["parts"] = [];
  words.blockIds.forEach((block, slot) => {
    const from = words.blockStarts[slot]!;
    const to = words.blockStarts[slot + 1] ?? words.words.length;
    const sentences: SlideSentence[] = [];
    let start = from;
    for (let i = from; i < to; i++) {
      if (endsSentence(words.words[i]!) || i === to - 1) {
        sentences.push({ start, end: i + 1, text: words.words.slice(start, i + 1).join(" ") });
        start = i + 1;
      }
    }
    parts.push({ part: present[block]![0], sentences });
  });
  return { words, parts };
}

/** The sentences of one part, or none. */
export function sentencesOf(slide: LessonSlide, part: SlidePart): SlideSentence[] {
  return slide.parts.find((p) => p.part === part)?.sentences ?? [];
}

/** Is this word inside this sentence? */
export const holds = (s: SlideSentence, word: number | null) => word !== null && word >= s.start && word < s.end;
