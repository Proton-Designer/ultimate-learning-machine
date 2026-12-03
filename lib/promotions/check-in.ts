import { addDaysToDateString, localDateString, resolveLocalTime } from "@/lib/date-utils";

/**
 * How many days after the person starts trying a lesson the check-in is due, and how many days a "still testing" answer waits before
 * the card comes back. The table's own default is 30 days; the product says "a few days later", so the time is set when the
 * promotion is written (never left to the default).
 */
export const CHECK_IN_DAYS = 3;

/** The start of the local day, CHECK_IN_DAYS days after today, in the person's own time zone (as an instant). */
export function checkInDueAt(now: Date, timezone: string): Date {
  return resolveLocalTime(addDaysToDateString(localDateString(now, timezone), CHECK_IN_DAYS), "00:00", timezone);
}

/**
 * Is a promotion whose last "still testing" answer was at `lastAnswerAt` due again? Days are the person's own: the answer waits
 * until CHECK_IN_DAYS local days have passed, so answering "still testing" does not bring the same card straight back.
 */
export function dueAgain(lastAnswerAt: Date, now: Date, timezone: string): boolean {
  return localDateString(now, timezone) >= addDaysToDateString(localDateString(lastAnswerAt, timezone), CHECK_IN_DAYS);
}

/** "Friday, December 5": a date written in the person's own time zone (not the browser's). */
export function dayLabel(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" }).format(instant);
}

/** "December 5, 2026": for answers that may be old. */
export function dateLabel(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "long", day: "numeric" }).format(instant);
}

/** The person's own time zone name if the runtime knows it, otherwise UTC (a bad stored name must not stop a save or a page). */
export function safeTimezone(name: unknown): string {
  if (typeof name !== "string" || name.length === 0) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return name;
  } catch {
    return "UTC";
  }
}
