import { addDaysToDateString, addMonthsToDateString, dayOfWeekFromDateString, localDateString } from "@/lib/date-utils";
import { firstOf, XP_APPLIED, XP_FREE_RECALL, XP_RECALL, XP_TEST, type XpRows } from "@/lib/self-mastery/xp/rule";

// The leaderboard's two periods: this calendar week (Monday to Sunday) and this calendar month, in a person's own time zone. Pure.

export type Period = "week" | "month";

/** Monday of the week that holds `today` (YYYY-MM-DD). */
export function weekStartOf(today: string): string {
  return addDaysToDateString(today, -((dayOfWeekFromDateString(today) + 6) % 7));
}

/** The 1st of the month that holds `today` (YYYY-MM-DD). */
export function monthStartOf(today: string): string {
  return `${today.slice(0, 8)}01`;
}

/** Points earned this week and this month, by the same rule as all points (lib/self-mastery/xp/rule): each earning counts once, at its first time. */
export function periodPoints(rows: XpRows, timezone: string, now: Date = new Date()): { week: number; month: number } {
  const day = (iso: string) => localDateString(new Date(iso), timezone);
  const today = localDateString(now, timezone);
  const week = weekStartOf(today);
  const month = monthStartOf(today);
  const parts: { each: number; got: { at: string }[] }[] = [
    { each: XP_RECALL, got: firstOf(rows.recalls, (r) => `${r.cardId} ${day(r.at)}`) },
    { each: XP_FREE_RECALL, got: firstOf(rows.remembered, (r) => `${r.lessonId} ${day(r.at)}`) },
    { each: XP_APPLIED, got: firstOf(rows.applied, (r) => r.lessonId) },
    { each: XP_TEST, got: firstOf(rows.passed, (r) => r.bookId) },
  ];
  const since = (start: string) => parts.reduce((s, p) => s + p.each * p.got.filter((g) => day(g.at) >= start).length, 0);
  return { week: since(week), month: since(month) };
}

export interface PeriodInfo {
  /** Days until the week starts again on Monday, today included (Monday: 7, Sunday: 1). */
  weekDaysLeft: number;
  /** When the month starts again, e.g. "Jan 1". */
  monthResets: string;
}

export function periodInfo(timezone: string, now: Date = new Date()): PeriodInfo {
  const today = localDateString(now, timezone);
  const next = addMonthsToDateString(monthStartOf(today), 1);
  const [y, m] = next.split("-").map(Number);
  const monthResets = new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return { weekDaysLeft: 7 - ((dayOfWeekFromDateString(today) + 6) % 7), monthResets };
}

/**
 * What a member pushed is true for the moment it was pushed. Seen later, a week or month that has since ended counts nothing, and "words today" from
 * another day is 0 (the viewer's own calendar decides; a member far away may be a few hours off at a boundary).
 */
export function stillCounts(updatedAt: string | null, timezone: string, now: Date = new Date()): { week: boolean; month: boolean; today: boolean } {
  if (!updatedAt || Number.isNaN(Date.parse(updatedAt))) return { week: true, month: true, today: false };
  const then = localDateString(new Date(updatedAt), timezone);
  const today = localDateString(now, timezone);
  return { week: then >= weekStartOf(today), month: then >= monthStartOf(today), today: then === today };
}
