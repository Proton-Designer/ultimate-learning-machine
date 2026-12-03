// Which ideas a person keeps missing, from their saved answers only (card F10). Pure.
import { localDateString } from "@/lib/date-utils";

/** How many of an idea's newest answers are looked at. */
export const LOOK_BACK = 5;
/** That many misses among them put the idea on the list. */
export const MISSES_TO_LIST = 2;
/** Again. */
export const MISS_RATING = 1;
/** Good or Easy: answered well. Hard is neither a miss nor answered well. */
export const WELL_RATING = 3;

export interface Answer {
  cardId: string;
  rating: number;
  /** The person said they were sure before seeing the answer. */
  sure: boolean;
  /** When it was answered (ISO). */
  at: string;
}

export interface Verdict {
  /** Misses among the newest LOOK_BACK answers. */
  misses: number;
  /** One of those misses came after "Sure". */
  sureMiss: boolean;
  /** When the newest of those was answered; null when there is none. */
  lastSureMissAt: string | null;
  lastMissAt: string;
  /** The card of the newest miss: the one a drill asks. */
  missedCardId: string;
  /** Answered well since the newest miss, but not yet on a later day. */
  wellSinceMiss: boolean;
}

/**
 * The idea is listed when, among its newest LOOK_BACK answers, it was missed MISSES_TO_LIST times, or missed once after "Sure"; and has not been answered
 * well on a later day (in the person's time zone) than the newest of those misses. Null: not listed. `answers` come in any order.
 */
export function judge(answers: readonly Answer[], timezone: string): Verdict | null {
  const newest = [...answers].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const misses = newest.slice(0, LOOK_BACK).filter((a) => a.rating === MISS_RATING);
  const last = misses[0];
  if (!last) return null;
  const lastSureMissAt = misses.find((a) => a.sure)?.at ?? null;
  const sureMiss = lastSureMissAt !== null;
  if (misses.length < MISSES_TO_LIST && !sureMiss) return null;

  const day = (iso: string) => localDateString(new Date(iso), timezone);
  const wellAfter = newest.filter((a) => a.rating >= WELL_RATING && Date.parse(a.at) > Date.parse(last.at));
  if (wellAfter.some((a) => day(a.at) > day(last.at))) return null;
  return { misses: misses.length, sureMiss, lastSureMissAt, lastMissAt: last.at, missedCardId: last.cardId, wellSinceMiss: wellAfter.length > 0 };
}

/** The ones not yet answered well since their miss first, then the most missed, then the most recently missed. */
export function byNeed(a: Verdict, b: Verdict): number {
  return Number(a.wellSinceMiss) - Number(b.wellSinceMiss) || b.misses - a.misses || Date.parse(b.lastMissAt) - Date.parse(a.lastMissAt);
}

/** The most ideas the "How sure you were" card names. */
export const SURE_SHOWN = 5;

/** Of the weak spots, those with a miss after "Sure" (card F15): the newest such miss first. No rule of its own: it only picks from judge()'s answers. */
export function sureMisses<T extends Verdict>(spots: readonly T[]): { shown: T[]; total: number } {
  const all = spots.filter((s) => s.lastSureMissAt !== null).sort((a, b) => Date.parse(b.lastSureMissAt!) - Date.parse(a.lastSureMissAt!));
  return { shown: all.slice(0, SURE_SHOWN), total: all.length };
}
