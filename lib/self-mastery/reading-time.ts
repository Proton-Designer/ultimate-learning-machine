// How long the words shown in a lesson take to read (card F15). Pure.

/** An unhurried silent reading speed: a lesson is read to be understood. */
export const WORDS_PER_MINUTE = 200;

/** Words: runs between spaces that hold a letter or a digit (a dash standing alone is not one). Text written without spaces counts low. */
export function countWords(texts: readonly (string | null | undefined)[]): number {
  return texts.reduce<number>((sum, t) => sum + (t ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length, 0);
}

/** To the nearest whole minute; what rounds to none is said as under one. */
export function readingTime(words: number): string {
  const minutes = Math.round(words / WORDS_PER_MINUTE);
  return minutes < 1 ? "under 1 min read" : `about ${minutes} min read`;
}
