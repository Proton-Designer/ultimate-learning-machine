// Free recall of a book (card F11): the shared limits and marks. Pure.

export const MARKS = ["remembered", "partly", "missed"] as const;
export type Mark = (typeof MARKS)[number];
export const isMark = (v: unknown): v is Mark => (MARKS as readonly unknown[]).includes(v);

/** The longest text one recall holds (the database holds the same limit). */
export const MAX_WRITTEN_CHARS = 20_000;
/** An AI suggestion looks at this many ideas at most. */
export const AI_MAX_IDEAS = 150;

export interface Counts {
  total: number;
  remembered: number;
  partly: number;
  missed: number;
  unmarked: number;
}
export function countMarks(marks: readonly (Mark | null)[]): Counts {
  const n = (m: Mark | null) => marks.filter((x) => x === m).length;
  return { total: marks.length, remembered: n("remembered"), partly: n("partly"), missed: n("missed"), unmarked: n(null) };
}
