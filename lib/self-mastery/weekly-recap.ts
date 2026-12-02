import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysToDateString, getWeekStartDate, localDateString, resolveLocalTime } from "@/lib/date-utils";

/**
 * The weekly recap on the library page. Worked out each time the page opens, from the signed-in person's OWN reviews: nothing is
 * stored, nothing is sent to an AI, and nothing is made up. A week is Sunday to Saturday in the PERSON's time zone (profiles.timezone), and
 * the recap is for the last COMPLETED week. Reviews of hidden (deleted) books are not counted.
 *
 * "Remembered" = a review not rated Again (rating 2, 3 or 4), the same reading of a rating the scheduler tuning uses (fsrs-tuning.ts).
 * With fewer than MIN_REVIEWS reviews in the week the recap says so and shows no percentage: a rate over three reviews is noise.
 */

/** A week with fewer reviews than this gets no percentage and no comparison. */
export const MIN_REVIEWS = 10;
/** A book is only named strongest / weakest when it has at least this many reviews in the week. */
export const MIN_BOOK_REVIEWS = 3;
/** A change smaller than this (percentage points) is "about the same". */
export const TREND_EPSILON_POINTS = 1;
const PAGE = 1000;
const MAX_PAGES = 30;

export interface ReviewForRecap {
  reviewedAt: string;
  rating: number;
  bookId: string;
}
export interface BookForRecap {
  id: string;
  title: string;
}
export interface WeekStats {
  reviews: number;
  daysStudied: number;
  rememberedPct: number | null;
}
export type RecapTrend = "up" | "down" | "flat" | "none";
export type WeeklyRecap =
  | { kind: "too_little"; weekStart: string; weekEnd: string; reviews: number; daysStudied: number; needed: number }
  | {
      kind: "ok";
      weekStart: string;
      weekEnd: string;
      reviews: number;
      daysStudied: number;
      rememberedPct: number;
      trend: RecapTrend;
      /** Percentage points against the week before; null when that week had too few reviews to compare with. */
      changePoints: number | null;
      strongestBook: { title: string; rememberedPct: number } | null;
      weakestBook: { title: string; rememberedPct: number } | null;
    };

export interface WeekRange {
  /** YYYY-MM-DD of the Sunday the week starts on, in the person's time zone. */
  start: string;
  /** YYYY-MM-DD of the Saturday it ends on (inclusive). */
  end: string;
  /** The first instant of the week and of the week after it. */
  startsAt: Date;
  endsAt: Date;
}

/** Last completed Sunday-to-Saturday week as of `now`, in `timezone`. */
export function lastCompletedWeek(now: Date, timezone: string, weeksBack = 0): WeekRange {
  const today = localDateString(now, timezone);
  const thisWeekStart = getWeekStartDate(today);
  const start = addDaysToDateString(thisWeekStart, -7 * (1 + weeksBack));
  const next = addDaysToDateString(start, 7);
  return { start, end: addDaysToDateString(start, 6), startsAt: resolveLocalTime(start, "00:00", timezone), endsAt: resolveLocalTime(next, "00:00", timezone) };
}

function statsFor(reviews: ReviewForRecap[], week: WeekRange, timezone: string): WeekStats {
  const inWeek = reviews.filter((r) => {
    const t = Date.parse(r.reviewedAt);
    return Number.isFinite(t) && t >= week.startsAt.getTime() && t < week.endsAt.getTime();
  });
  const days = new Set(inWeek.map((r) => localDateString(new Date(r.reviewedAt), timezone)));
  const remembered = inWeek.filter((r) => r.rating >= 2).length;
  return {
    reviews: inWeek.length,
    daysStudied: days.size,
    rememberedPct: inWeek.length >= MIN_REVIEWS ? Math.round((remembered / inWeek.length) * 100) : null,
  };
}

/** Pure: the recap from the person's reviews (already limited to the two weeks), their visible books and their time zone. */
export function buildWeeklyRecap(input: { reviews: ReviewForRecap[]; books: BookForRecap[]; timezone: string; now: Date }): WeeklyRecap {
  const { books, timezone, now } = input;
  const visible = new Set(books.map((b) => b.id));
  // A review of a hidden book is not counted, whatever the caller passed in.
  const reviews = input.reviews.filter((r) => visible.has(r.bookId));
  const week = lastCompletedWeek(now, timezone);
  const before = lastCompletedWeek(now, timezone, 1);
  const cur = statsFor(reviews, week, timezone);
  const base = { weekStart: week.start, weekEnd: week.end, reviews: cur.reviews, daysStudied: cur.daysStudied };
  if (cur.rememberedPct === null) return { kind: "too_little", ...base, needed: MIN_REVIEWS };

  const prev = statsFor(reviews, before, timezone);
  const changePoints = prev.rememberedPct === null ? null : cur.rememberedPct - prev.rememberedPct;
  const trend: RecapTrend = changePoints === null ? "none" : changePoints > TREND_EPSILON_POINTS ? "up" : changePoints < -TREND_EPSILON_POINTS ? "down" : "flat";

  const perBook = new Map<string, { n: number; ok: number }>();
  for (const r of reviews) {
    const t = Date.parse(r.reviewedAt);
    if (!(t >= week.startsAt.getTime() && t < week.endsAt.getTime())) continue;
    const e = perBook.get(r.bookId) ?? { n: 0, ok: 0 };
    e.n += 1;
    if (r.rating >= 2) e.ok += 1;
    perBook.set(r.bookId, e);
  }
  const titles = new Map(books.map((b) => [b.id, b.title]));
  const ranked = [...perBook.entries()]
    .filter(([, e]) => e.n >= MIN_BOOK_REVIEWS)
    .map(([id, e]) => ({ title: titles.get(id) ?? "", rememberedPct: Math.round((e.ok / e.n) * 100) }))
    .filter((b) => b.title);
  let strongestBook: { title: string; rememberedPct: number } | null = null;
  let weakestBook: { title: string; rememberedPct: number } | null = null;
  if (ranked.length >= 2) {
    for (const b of ranked) {
      if (!strongestBook || b.rememberedPct > strongestBook.rememberedPct) strongestBook = b;
      if (!weakestBook || b.rememberedPct < weakestBook.rememberedPct) weakestBook = b;
    }
    if (strongestBook && weakestBook && strongestBook.rememberedPct === weakestBook.rememberedPct) strongestBook = weakestBook = null; // no real difference to name
  }
  return { kind: "ok", ...base, rememberedPct: cur.rememberedPct, trend, changePoints, strongestBook, weakestBook };
}

function validZone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/**
 * The recap for `userId`: every query is filtered by that person (row security also applies when the client is theirs).
 * Throws on a database error; the caller decides what the page shows then.
 */
export async function getWeeklyRecap(supabase: SupabaseClient, userId: string, now: Date): Promise<WeeklyRecap> {
  const { data: profile, error: profileError } = await supabase.from("profiles").select("timezone").eq("user_id", userId).maybeSingle();
  if (profileError) throw profileError;
  const timezone = validZone((profile as { timezone?: string | null } | null)?.timezone);

  // Hidden books (deleted_at set) are left out here, in the query, and again inside buildWeeklyRecap.
  const { data: bookRows, error: booksError } = await supabase.from("books").select("id, title").eq("user_id", userId).is("deleted_at", null);
  if (booksError) throw booksError;
  const books = ((bookRows ?? []) as { id: string; title: string }[]).map((b) => ({ id: b.id, title: b.title }));

  const from = lastCompletedWeek(now, timezone, 1).startsAt.toISOString();
  const to = lastCompletedWeek(now, timezone).endsAt.toISOString();
  const reviews: ReviewForRecap[] = [];
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new Error("Too many reviews in the last two weeks to read.");
    const { data, error } = await supabase
      .from("reviews")
      .select("reviewed_at, rating, book_id")
      .eq("user_id", userId)
      .gte("reviewed_at", from)
      .lt("reviewed_at", to)
      .order("reviewed_at", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as { reviewed_at: string; rating: number; book_id: string }[];
    for (const r of rows) reviews.push({ reviewedAt: r.reviewed_at, rating: r.rating, bookId: r.book_id });
    if (rows.length < PAGE) break;
  }
  return buildWeeklyRecap({ reviews, books, timezone, now });
}
