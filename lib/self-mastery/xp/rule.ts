import { localDateString } from "@/lib/date-utils";

// Points for recalling and applying, and for nothing else (card F22): never for swipes, time spent or opening a page. Pure; worked out from saved rows.

/** A card answered Good or Easy; a card counts once a day, so answering it again at once earns nothing. */
export const XP_RECALL = 10;
/** An idea marked "remembered" in "Write what you remember"; an idea counts once a day. */
export const XP_FREE_RECALL = 5;
/** A check-in on "Try this" answered "I do this now"; a lesson counts once. */
export const XP_APPLIED = 50;
/** A book's final test passed; a book counts once. */
export const XP_TEST = 100;

export interface XpRows {
  /** Answers rated Good or Easy. */
  recalls: readonly { cardId: string; at: string }[];
  remembered: readonly { lessonId: string; at: string }[];
  applied: readonly { lessonId: string; at: string }[];
  passed: readonly { bookId: string; at: string }[];
}

export interface Xp {
  total: number;
  /** Earned on the last seven local days, today included. */
  week: number;
  recall: number;
  freeRecall: number;
  applied: number;
  tests: number;
}

/** One earning per key, at its earliest time. */
export function firstOf<T extends { at: string }>(rows: readonly T[], key: (row: T) => string): { at: string }[] {
  const first = new Map<string, T>();
  for (const row of rows) {
    const k = key(row);
    const known = first.get(k);
    if (!known || Date.parse(row.at) < Date.parse(known.at)) first.set(k, row);
  }
  return [...first.values()];
}

export function xpOf(rows: XpRows, timezone: string, now: Date = new Date()): Xp {
  const day = (iso: string) => localDateString(new Date(iso), timezone);
  const [y, m, d] = localDateString(now, timezone).split("-").map(Number);
  // the first of the last seven local days, as a date (calendar arithmetic, so a day of 23 or 25 hours changes nothing)
  const since = new Date(Date.UTC(y!, m! - 1, d! - 6)).toISOString().slice(0, 10);

  const parts = {
    recall: { each: XP_RECALL, got: firstOf(rows.recalls, (r) => `${r.cardId} ${day(r.at)}`) },
    freeRecall: { each: XP_FREE_RECALL, got: firstOf(rows.remembered, (r) => `${r.lessonId} ${day(r.at)}`) },
    applied: { each: XP_APPLIED, got: firstOf(rows.applied, (r) => r.lessonId) },
    tests: { each: XP_TEST, got: firstOf(rows.passed, (r) => r.bookId) },
  };
  const sum = (p: { each: number; got: { at: string }[] }) => p.each * p.got.length;
  const all = Object.values(parts);
  return {
    total: all.reduce((s, p) => s + sum(p), 0),
    week: all.reduce((s, p) => s + p.each * p.got.filter((g) => day(g.at) >= since).length, 0),
    recall: sum(parts.recall),
    freeRecall: sum(parts.freeRecall),
    applied: sum(parts.applied),
    tests: sum(parts.tests),
  };
}
