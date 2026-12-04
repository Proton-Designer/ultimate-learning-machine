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

/** What a card is counted by. `idea` is the lesson's core claim; a lesson may have none. */
type CardWords = { title: string; idea?: string | null; why: string | null; action: string | null };

/**
 * The idea, why it works and what to do, cut so the whole card is about a minute's reading. The idea comes first: it is cut only when it alone is longer
 * than that. Of the room left, half is kept for what to do, when it needs that much.
 */
export function shortIdea(card: CardWords): { idea?: string; why: string | null; action: string | null; shortened: boolean } {
  const said = card.idea == null ? {} : { idea: card.idea };
  if (countWords([card.title, card.idea, card.why, card.action]) <= FEED_IDEA_WORDS) return { ...said, why: card.why, action: card.action, shortened: false };
  const idea = card.idea == null ? null : firstSentences(card.idea, FEED_IDEA_WORDS - countWords([card.title]));
  const room = FEED_IDEA_WORDS - countWords([card.title, idea]);
  const why = card.why === null ? null : firstSentences(card.why, room - Math.min(countWords([card.action]), Math.floor(room / 2)));
  const action = card.action === null ? null : firstSentences(card.action, room - countWords([why]));
  const cut = (now: string | null, before: string | null | undefined) => now !== (before?.trimEnd() ?? null);
  return { ...(idea === null ? {} : { idea }), why, action, shortened: cut(idea, card.idea) || cut(why, card.why) || cut(action, card.action) };
}

/** The quote for a card that reads in under half a minute (card row 11): whole, or not at all when the card would pass about a minute. Null when it isn't shown. */
export function quoteForShort(card: CardWords, quote: string | null | undefined): string | null {
  const own = quote?.trim();
  if (!own || countWords([own]) === 0) return null;
  const words = countWords([card.title, card.idea, card.why, card.action]);
  return words < FEED_SHORT_WORDS && words + countWords([own]) <= FEED_IDEA_WORDS ? own : null;
}

/**
 * The idea's saved example (the AI's words) on the same card, after the quote it shows: only while the card with that quote still reads in under half a
 * minute, whole, and only if the card then stays within about a minute. Null when it isn't shown.
 */
export function exampleForShort(card: CardWords, quote: string | null, example: string | null | undefined): string | null {
  const own = example?.trim();
  if (!own || countWords([own]) === 0) return null;
  const words = countWords([card.title, card.idea, card.why, card.action, quote]);
  return words < FEED_SHORT_WORDS && words + countWords([own]) <= FEED_IDEA_WORDS ? own : null;
}
