// AI text on its way into the database. The database refuses a NUL and half a character (one half of an emoji, say), and the whole answer, already paid
// for, would be lost with it.

/** The text without NULs; a half character becomes the replacement sign. */
export const storable = (text: string): string => text.replace(/\u0000/g, "").toWellFormed();

/** At most `max` units of a text's length, never ending in the first half of a character. */
export function cutWhole(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
