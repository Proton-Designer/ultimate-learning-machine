// A feed card is for reading in about a minute (card F27). A longer idea is shown cut at a sentence, and the card says so. Nothing is reworded. Pure.
import { WORDS_PER_MINUTE, countWords } from "@/lib/self-mastery/reading-time";

export const FEED_IDEA_WORDS = WORDS_PER_MINUTE;
/** Under this many words (half a minute) a card has room for the book's own words. */
export const FEED_SHORT_WORDS = WORDS_PER_MINUTE / 2;

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

/** The first whole sentences that fit in `allowance` words; always at least the first, however long. */
export function firstSentences(text: string, allowance: number): string {
  let out = "";
  for (const { segment } of sentences.segment(text)) {
    if (out && countWords([out + segment]) > allowance) break;
    out += segment;
  }
  return out.trimEnd();
}

/** Why it works and what to do, cut so the whole card is about a minute's reading. Half the room is kept for what to do, when it needs that much. */
export function shortIdea(idea: { title: string; why: string | null; action: string | null }): { why: string | null; action: string | null; shortened: boolean } {
  if (countWords([idea.title, idea.why, idea.action]) <= FEED_IDEA_WORDS) return { why: idea.why, action: idea.action, shortened: false };
  const room = FEED_IDEA_WORDS - countWords([idea.title]);
  const why = idea.why === null ? null : firstSentences(idea.why, room - Math.min(countWords([idea.action]), Math.floor(room / 2)));
  const action = idea.action === null ? null : firstSentences(idea.action, room - countWords([why]));
  return { why, action, shortened: why !== (idea.why?.trimEnd() ?? null) || action !== (idea.action?.trimEnd() ?? null) };
}

/** The quote for a card that reads in under half a minute (card row 11): whole, or not at all when the card would pass about a minute. Null when it isn't shown. */
export function quoteForShort(idea: { title: string; why: string | null; action: string | null }, quote: string | null | undefined): string | null {
  const own = quote?.trim();
  if (!own || countWords([own]) === 0) return null;
  const words = countWords([idea.title, idea.why, idea.action]);
  return words < FEED_SHORT_WORDS && words + countWords([own]) <= FEED_IDEA_WORDS ? own : null;
}

/**
 * The idea's saved example (the AI's words) on the same card, after the quote it shows: only while the card with that quote still reads in under half a
 * minute, whole, and only if the card then stays within about a minute. Null when it isn't shown.
 */
export function exampleForShort(idea: { title: string; why: string | null; action: string | null }, quote: string | null, example: string | null | undefined): string | null {
  const own = example?.trim();
  if (!own || countWords([own]) === 0) return null;
  const words = countWords([idea.title, idea.why, idea.action, quote]);
  return words < FEED_SHORT_WORDS && words + countWords([own]) <= FEED_IDEA_WORDS ? own : null;
}
