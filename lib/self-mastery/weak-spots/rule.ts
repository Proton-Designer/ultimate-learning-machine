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
  const sureMiss = misses.some((a) => a.sure);
  if (misses.length < MISSES_TO_LIST && !sureMiss) return null;

  const day = (iso: string) => localDateString(new Date(iso), timezone);
  const wellAfter = newest.filter((a) => a.rating >= WELL_RATING && Date.parse(a.at) > Date.parse(last.at));
  if (wellAfter.some((a) => day(a.at) > day(last.at))) return null;
  return { misses: misses.length, sureMiss, lastMissAt: last.at, missedCardId: last.cardId, wellSinceMiss: wellAfter.length > 0 };
}

/** The ones not yet answered well since their miss first, then the most missed, then the most recently missed. */
export function byNeed(a: Verdict, b: Verdict): number {
  return Number(a.wellSinceMiss) - Number(b.wellSinceMiss) || b.misses - a.misses || Date.parse(b.lastMissAt) - Date.parse(a.lastMissAt);
}
