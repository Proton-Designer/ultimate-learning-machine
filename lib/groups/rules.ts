import { stillCounts, type Period } from "./periods";

export interface GroupReading {
  /** The book the member is reading now; null when they haven't opened one in the reader. */
  title: string | null;
  /** 0 to 100; null when the book's length isn't known. */
  pct: number | null;
  wordsToday: number;
}
export interface GroupMember {
  userId: string;
  name: string;
  showPoints: boolean;
  points: number | null;
  /** Points this calendar week (from Monday). */
  week: number | null;
  /** Points this calendar month. */
  month: number | null;
  showReading: boolean;
  /** Only when the member shows their reading here and their app has sent it. */
  reading: GroupReading | null;
  /** When the member's own app last sent their points and reading. */
  updatedAt: string | null;
}
export interface GroupBook {
  userId: string;
  bookId: string;
  title: string;
  ideas: { title: string; claim: string }[];
  sharedAt: string;
}
export interface Group {
  id: string;
  name: string;
  isOwner: boolean;
  members: GroupMember[];
  books: GroupBook[];
}

/** Members who show their points, most points in the period first; then in all; then by name. The others are not ranked. */
export function leaderboard(members: readonly GroupMember[], period: Period = "week"): GroupMember[] {
  const of = (m: GroupMember) => (period === "week" ? m.week : m.month) ?? 0;
  return members.filter((m) => m.showPoints && m.points !== null).sort((a, b) => of(b) - of(a) || (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name));
}

/** A week, a month or a day that has ended since the member's app last sent their numbers counts nothing now. */
export function freshen(member: GroupMember, timezone: string, now: Date = new Date()): GroupMember {
  const still = stillCounts(member.updatedAt, timezone, now);
  return {
    ...member,
    week: member.week === null ? null : still.week ? member.week : 0,
    month: member.month === null ? null : still.month ? member.month : 0,
    reading: member.reading ? { ...member.reading, wordsToday: still.today ? member.reading.wordsToday : 0 } : null,
  };
}

/** Short word counts: 950, 3.1k, 12k. */
export function shortCount(n: number): string {
  const whole = Math.max(0, Math.round(n));
  if (whole < 1000) return String(whole);
  const k = whole / 1000;
  return `${k < 10 ? Math.floor(k * 10) / 10 : Math.floor(k)}k`;
}
