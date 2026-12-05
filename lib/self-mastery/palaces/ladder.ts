/**
 * The book's review ladder for a whole palace (Unlimited Memory, chapter 9). Pure.
 *
 * Step 0: never learned, nothing due. Steps 1 to 10 are the rungs: 10 minutes (walk it backward), 1 hour, 1 day, 3, 7, 14, 21 and 28 days, then 2 and
 * 3 months (counted as 60 and 90 days).
 * - A learning walk on a palace never learned puts it on rung 1. Later learning walks change nothing: only recall moves it.
 * - A recall with nothing missed moves it up one rung (rung 10 stays on 10).
 * - Some missed, but no more than half: it stays on its rung, due again after that rung's wait.
 * - More than half missed: back to the 1-day rung (never up: a palace below it stays where it is).
 * A recall on a palace never learned counts as being on rung 1.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Wait before the next walk, by rung (index 1 to 10). */
export const RUNG_WAIT_MS = [0, 10 * MIN, HOUR, DAY, 3 * DAY, 7 * DAY, 14 * DAY, 21 * DAY, 28 * DAY, 60 * DAY, 90 * DAY] as const;
export const TOP_RUNG = 10;
export const ONE_DAY_RUNG = 3;

/** How a rung's wait is said: "10 minutes", "1 hour", "3 days", "2 months". */
export const RUNG_WORDS = ["", "10 minutes", "1 hour", "1 day", "3 days", "7 days", "14 days", "21 days", "28 days", "2 months", "3 months"] as const;

export type Walk = { mode: "learn" } | { mode: "recall"; total: number; missed: number };
export interface Rung {
  step: number;
  dueAt: Date | null;
}

const at = (step: number, now: Date): Rung => ({ step, dueAt: new Date(now.getTime() + RUNG_WAIT_MS[step]!) });

export function nextRung(step: number, walk: Walk, now: Date): Rung | null {
  const current = Math.min(TOP_RUNG, Math.max(0, Math.trunc(step)));
  if (walk.mode === "learn") return current === 0 ? at(1, now) : null;
  const base = Math.max(1, current);
  if (walk.missed <= 0) return at(Math.min(TOP_RUNG, base + 1), now);
  if (walk.missed * 2 > walk.total) return at(Math.min(base, ONE_DAY_RUNG), now);
  return at(base, now);
}

/** "due now", "due in 10 minutes", "due in 3 hours", "due in 2 days", or null when nothing is due (never learned). */
export function dueWords(dueAt: string | null, now: Date): string | null {
  if (!dueAt) return null;
  const left = new Date(dueAt).getTime() - now.getTime();
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return "due now";
  const plural = (n: number, unit: string) => `due in ${n} ${unit}${n === 1 ? "" : "s"}`;
  if (left < HOUR) return plural(Math.max(1, Math.ceil(left / MIN)), "minute");
  if (left < DAY) return plural(Math.ceil(left / HOUR), "hour");
  return plural(Math.ceil(left / DAY), "day");
}

export const isDue = (dueAt: string | null, now: Date): boolean => dueAt !== null && new Date(dueAt).getTime() <= now.getTime();
