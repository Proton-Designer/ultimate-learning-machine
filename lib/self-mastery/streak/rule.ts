// A streak of days with something answered from memory, with one freeze day (card F23). Pure; worked out from saved rows.

/** A used freeze is back this many days after the day it covered. */
export const FREEZE_BACK_AFTER = 7;

export interface Streak {
  /** Days with an answer, in a row (a day covered by the freeze keeps the row but is not counted). 0: none running. */
  days: number;
  longest: number;
  /** Something was answered today. */
  today: boolean;
  /** Yesterday was missed: the freeze covers it if something is answered today. */
  freezeNeeded: boolean;
  /** The freeze can cover a missed day now. */
  freezeReady: boolean;
}

const MS = 86_400_000;
const number = (day: string) => Date.parse(`${day}T00:00:00Z`) / MS;

/** `days`: the local dates (YYYY-MM-DD) on which something was answered, in any order, repeats allowed. */
export function streakOf(days: readonly string[], today: string): Streak {
  const now = number(today);
  const all = [...new Set(days)].map(number).filter((d) => d <= now).sort((a, b) => a - b);
  let count = 0;
  let longest = 0;
  let last: number | null = null;
  let frozen: number | null = null;
  const ready = (missed: number) => frozen === null || missed - frozen >= FREEZE_BACK_AFTER;
  for (const d of all) {
    const gap = last === null ? null : d - last;
    if (gap === 1) count += 1;
    else if (gap === 2 && ready(d - 1)) {
      frozen = d - 1;
      count += 1;
    } else {
      count = 1;
      frozen = null;
    }
    last = d;
    longest = Math.max(longest, count);
  }
  const gap = last === null ? null : now - last;
  const freezeNeeded = gap === 2 && ready(now - 1);
  const running = gap === 0 || gap === 1 || freezeNeeded;
  return { days: running ? count : 0, longest, today: gap === 0, freezeNeeded, freezeReady: !running || (freezeNeeded ? true : ready(gap === 0 ? now + 1 : now)) };
}
