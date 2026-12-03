// Text from a file, an AI or a person on its way into the database. The database refuses a NUL and half a character (one half of an emoji, say), and
// the whole row is lost with it: a book that cannot be processed, an AI answer already paid for, a review or a note.

/** The text without NULs; a half character becomes the replacement sign. (A pattern, not toWellFormed(): this also runs in older browsers.) */
export const storable = (text: string): string => text.replace(/\u0000/g, "").replace(/\p{Surrogate}/gu, "\uFFFD");

/** At most `max` units of a text's length, never ending in the first half of a character. */
export function cutWhole(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
