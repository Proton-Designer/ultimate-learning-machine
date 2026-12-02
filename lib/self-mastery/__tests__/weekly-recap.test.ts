import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "@/lib/reader/server/__tests__/fake-db";
import { MIN_REVIEWS, buildWeeklyRecap, getWeeklyRecap, lastCompletedWeek, type BookForRecap, type ReviewForRecap } from "../weekly-recap";

// Wednesday 2 Dec 2026, 09:00 in Chicago (UTC-6). Last completed week: Sun 22 Nov to Sat 28 Nov; the week before: 15 to 21 Nov.
const NOW = new Date("2026-12-02T15:00:00Z");
const TZ = "America/Chicago";
const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const books: BookForRecap[] = [{ id: A, title: "Book A" }, { id: B, title: "Book B" }];

/** n reviews on one instant, `ok` of them remembered (rating 3), the rest Again (rating 1). */
function reviews(n: number, ok: number, at: string, bookId = A): ReviewForRecap[] {
  return Array.from({ length: n }, (_, i) => ({ reviewedAt: at, rating: i < ok ? 3 : 1, bookId }));
}
const LAST = "2026-11-24T18:00:00Z"; // Tue 24 Nov, noon in Chicago
const BEFORE = "2026-11-17T18:00:00Z"; // Tue 17 Nov

describe("lastCompletedWeek", () => {
  it("is the Sunday-to-Saturday week before this one, in the person's own zone", () => {
    const w = lastCompletedWeek(NOW, TZ);
    expect([w.start, w.end]).toEqual(["2026-11-22", "2026-11-28"]);
    expect(w.startsAt.toISOString()).toBe("2026-11-22T06:00:00.000Z");
    expect(w.endsAt.toISOString()).toBe("2026-11-29T06:00:00.000Z");
  });
  it("on a Sunday morning it is the week that just ended; late Saturday night it is still the week before", () => {
    expect(lastCompletedWeek(new Date("2026-11-29T14:00:00Z"), TZ).start).toBe("2026-11-22"); // Sun 29 Nov 08:00 Chicago
    expect(lastCompletedWeek(new Date("2026-11-29T05:00:00Z"), TZ).start).toBe("2026-11-15"); // Sat 28 Nov 23:00 Chicago: this week is not over
  });
  it("another zone gives another week for the same instant", () => {
    // Sat 28 Nov 23:00 Chicago is already Sun 29 Nov 18:00 in Auckland
    expect(lastCompletedWeek(new Date("2026-11-29T05:00:00Z"), "Pacific/Auckland").start).toBe("2026-11-22");
  });
});

describe("buildWeeklyRecap", () => {
  it("too few reviews: says so with the real count and gives no percentage", () => {
    const r = buildWeeklyRecap({ reviews: reviews(MIN_REVIEWS - 1, MIN_REVIEWS - 1, LAST), books, timezone: TZ, now: NOW });
    expect(r.kind).toBe("too_little");
    expect(r).toMatchObject({ reviews: MIN_REVIEWS - 1, needed: MIN_REVIEWS });
    expect(r).not.toHaveProperty("rememberedPct");
  });
  it("no reviews at all is also too little, with zero counts", () => {
    expect(buildWeeklyRecap({ reviews: [], books, timezone: TZ, now: NOW })).toMatchObject({ kind: "too_little", reviews: 0, daysStudied: 0 });
  });
  it("exactly the minimum is enough (positive control for the boundary)", () => {
    expect(buildWeeklyRecap({ reviews: reviews(MIN_REVIEWS, MIN_REVIEWS, LAST), books, timezone: TZ, now: NOW }).kind).toBe("ok");
  });
  it("counts reviews, days studied and the share remembered (Hard, Good and Easy count; Again does not)", () => {
    const rs: ReviewForRecap[] = [
      ...reviews(3, 3, "2026-11-23T18:00:00Z"),
      ...reviews(3, 3, "2026-11-25T18:00:00Z"),
      ...[1, 2, 3, 4].map((rating) => ({ reviewedAt: "2026-11-27T18:00:00Z", rating, bookId: A })),
    ];
    const r = buildWeeklyRecap({ reviews: rs, books, timezone: TZ, now: NOW });
    expect(r).toMatchObject({ kind: "ok", reviews: 10, daysStudied: 3, rememberedPct: 90 });
  });
  it("days are the person's own days: two reviews either side of local midnight are two days, not one UTC day", () => {
    const rs = [...reviews(9, 9, "2026-11-24T18:00:00Z"), ...reviews(1, 1, "2026-11-23T05:30:00Z"), ...reviews(1, 1, "2026-11-23T07:00:00Z")]; // 23:30 on the 22nd, 01:00 on the 23rd (Chicago)
    expect(buildWeeklyRecap({ reviews: rs, books, timezone: TZ, now: NOW })).toMatchObject({ reviews: 11, daysStudied: 3 });
    expect(buildWeeklyRecap({ reviews: rs, books, timezone: "UTC", now: NOW })).toMatchObject({ daysStudied: 2 });
  });
  it("week edges follow the person's zone: Saturday 23:59 counts, Sunday 00:00 does not, and the Saturday before does not", () => {
    const rs = [
      ...reviews(MIN_REVIEWS, MIN_REVIEWS, LAST),
      ...reviews(1, 0, "2026-11-29T05:59:00Z"), // Sat 28 Nov 23:59 Chicago: in last week (Again)
      ...reviews(5, 0, "2026-11-29T06:00:00Z"), // Sun 29 Nov 00:00 Chicago: this week, left out
      ...reviews(5, 0, "2026-11-22T05:59:00Z"), // Sat 21 Nov 23:59 Chicago: the week before, left out
    ];
    const r = buildWeeklyRecap({ reviews: rs, books, timezone: TZ, now: NOW });
    expect(r).toMatchObject({ kind: "ok", reviews: MIN_REVIEWS + 1, rememberedPct: 91 });
  });
  it("the first instant of the week counts (Sunday 00:00 in the person's zone)", () => {
    const rs = [...reviews(MIN_REVIEWS - 1, MIN_REVIEWS - 1, LAST), ...reviews(1, 1, "2026-11-22T06:00:00Z")];
    expect(buildWeeklyRecap({ reviews: rs, books, timezone: TZ, now: NOW })).toMatchObject({ kind: "ok", reviews: MIN_REVIEWS });
  });
  it("a book's own share remembered counts Hard as remembered too", () => {
    const hard = (n: number, bookId: string): ReviewForRecap[] => Array.from({ length: n }, () => ({ reviewedAt: LAST, rating: 2, bookId }));
    const rs = [...hard(5, A), ...reviews(5, 5, LAST, B)];
    // book A: 5 Hard = 100% remembered; book B: 5 Good = 100%: equal, so nothing is named. If Hard were not counted A would read 0% and be named weakest.
    expect(buildWeeklyRecap({ reviews: rs, books, timezone: TZ, now: NOW })).toMatchObject({ rememberedPct: 100, strongestBook: null, weakestBook: null });
  });
  it("reviews of hidden books are not counted, even when handed in", () => {
    const rs = [...reviews(6, 6, LAST, A), ...reviews(20, 0, LAST, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")];
    expect(buildWeeklyRecap({ reviews: rs, books, timezone: TZ, now: NOW })).toMatchObject({ kind: "too_little", reviews: 6 });
  });
  it("compares with the week before: up, down, about the same, and nothing when that week had too few reviews", () => {
    const week = (okLast: number, okBefore: number, nBefore = 20) => buildWeeklyRecap({ reviews: [...reviews(20, okLast, LAST), ...reviews(nBefore, okBefore, BEFORE)], books, timezone: TZ, now: NOW });
    expect(week(18, 14)).toMatchObject({ rememberedPct: 90, trend: "up", changePoints: 20 });
    expect(week(10, 14)).toMatchObject({ trend: "down", changePoints: -20 });
    expect(week(15, 15)).toMatchObject({ trend: "flat", changePoints: 0 });
    expect(week(18, 4, 5)).toMatchObject({ trend: "none", changePoints: null });
    expect(week(18, 0, 0)).toMatchObject({ trend: "none", changePoints: null });
  });
  it("a change of one point or less is 'about the same'; two points is a change", () => {
    const week = (okBefore: number, nBefore: number) => buildWeeklyRecap({ reviews: [...reviews(100, 80, LAST), ...reviews(nBefore, okBefore, BEFORE)], books, timezone: TZ, now: NOW });
    expect(week(79, 100)).toMatchObject({ trend: "flat", changePoints: 1 });
    expect(week(78, 100)).toMatchObject({ trend: "up", changePoints: 2 });
  });
  it("names the strongest and weakest book only when two books have enough reviews to compare", () => {
    const base = [...reviews(5, 5, LAST, A), ...reviews(5, 2, LAST, B)];
    expect(buildWeeklyRecap({ reviews: base, books, timezone: TZ, now: NOW })).toMatchObject({ strongestBook: { title: "Book A", rememberedPct: 100 }, weakestBook: { title: "Book B", rememberedPct: 40 } });
    // a book with two reviews is not named
    const thin = [...reviews(8, 8, LAST, A), ...reviews(2, 0, LAST, B)];
    expect(buildWeeklyRecap({ reviews: thin, books, timezone: TZ, now: NOW })).toMatchObject({ strongestBook: null, weakestBook: null });
    // no real difference: nothing named
    const same = [...reviews(5, 4, LAST, A), ...reviews(5, 4, LAST, B)];
    expect(buildWeeklyRecap({ reviews: same, books, timezone: TZ, now: NOW })).toMatchObject({ strongestBook: null, weakestBook: null });
    // one book only: nothing named
    expect(buildWeeklyRecap({ reviews: reviews(12, 6, LAST, A), books, timezone: TZ, now: NOW })).toMatchObject({ strongestBook: null, weakestBook: null });
  });
});

function seed(db: FakeDb, rs: { user: string; at: string; rating: number; book: string }[]) {
  db.seed("profiles", [{ user_id: ME, timezone: TZ }, { user_id: OTHER, timezone: "Pacific/Auckland" }]);
  db.seed("books", [
    { id: A, user_id: ME, title: "Book A", deleted_at: null },
    { id: B, user_id: ME, title: "Hidden book", deleted_at: "2026-11-30T00:00:00Z" },
    { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", user_id: OTHER, title: "Their book", deleted_at: null },
  ]);
  db.seed("reviews", rs.map((r, i) => ({ id: `r${i}`, user_id: r.user, reviewed_at: r.at, rating: r.rating, book_id: r.book })));
}
const asClient = (db: FakeDb) => db as unknown as SupabaseClient;

describe("getWeeklyRecap (the queries)", () => {
  it("works from the caller's own reviews only: another person's reviews are never counted", async () => {
    const db = new FakeDb();
    seed(db, [
      ...Array.from({ length: 10 }, () => ({ user: ME, at: LAST, rating: 3, book: A })),
      ...Array.from({ length: 50 }, () => ({ user: OTHER, at: LAST, rating: 1, book: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" })),
    ]);
    const r = await getWeeklyRecap(asClient(db), ME, NOW);
    expect(r).toMatchObject({ kind: "ok", reviews: 10, rememberedPct: 100 });
    for (const table of ["profiles", "books", "reviews"]) expect(db.filtersSeen.some((f) => f.table === table && f.col === "user_id" && f.op === "eq")).toBe(true);
  });
  it("leaves out reviews of hidden books (deleted_at set)", async () => {
    const db = new FakeDb();
    seed(db, [
      ...Array.from({ length: 10 }, () => ({ user: ME, at: LAST, rating: 3, book: A })),
      ...Array.from({ length: 30 }, () => ({ user: ME, at: LAST, rating: 1, book: B })), // hidden book: must not drag the number down
    ]);
    expect(await getWeeklyRecap(asClient(db), ME, NOW)).toMatchObject({ kind: "ok", reviews: 10, rememberedPct: 100 });
    expect(db.filtersSeen.some((f) => f.table === "books" && f.col === "deleted_at" && f.op === "is")).toBe(true);
  });
  it("reads only the last two weeks and uses the person's zone from their profile", async () => {
    const db = new FakeDb();
    seed(db, [
      ...Array.from({ length: 10 }, () => ({ user: ME, at: LAST, rating: 3, book: A })),
      ...Array.from({ length: 40 }, () => ({ user: ME, at: "2026-10-01T12:00:00Z", rating: 1, book: A })), // long ago: not read
    ]);
    const r = await getWeeklyRecap(asClient(db), ME, NOW);
    expect(r).toMatchObject({ weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 10 });
    expect(db.filtersSeen.filter((f) => f.table === "reviews" && f.col === "reviewed_at").map((f) => f.op).sort()).toEqual(["gte", "lt"]);
  });
  it("reads every page when there are more than 1000 reviews", async () => {
    const db = new FakeDb();
    seed(db, Array.from({ length: 2500 }, (_, i) => ({ user: ME, at: `2026-11-24T18:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`, rating: i % 2 ? 3 : 1, book: A })));
    expect(await getWeeklyRecap(asClient(db), ME, NOW)).toMatchObject({ kind: "ok", reviews: 2500, rememberedPct: 50 });
  });
  it("an unknown time zone in the profile falls back to UTC instead of failing", async () => {
    const db = new FakeDb();
    seed(db, Array.from({ length: 10 }, () => ({ user: ME, at: LAST, rating: 3, book: A })));
    db.tables.profiles = [{ user_id: ME, timezone: "Not/AZone" }];
    expect(await getWeeklyRecap(asClient(db), ME, NOW)).toMatchObject({ kind: "ok", reviews: 10 });
  });
  it.each(["profiles", "books", "reviews"])("a database error reading %s is thrown, never turned into numbers", async (table) => {
    const db = new FakeDb();
    seed(db, Array.from({ length: 10 }, () => ({ user: ME, at: LAST, rating: 3, book: A })));
    const real = db.from.bind(db);
    const boom = { select: () => boom, eq: () => boom, is: () => boom, gte: () => boom, lt: () => boom, order: () => boom, range: () => boom, maybeSingle: () => boom, then: (res: (v: unknown) => void) => res({ data: null, error: new Error(`${table} down`) }) };
    db.from = ((t: string) => (t === table ? boom : real(t))) as typeof db.from;
    await expect(getWeeklyRecap(asClient(db), ME, NOW)).rejects.toThrow(`${table} down`);
  });
  it("a database error is thrown, never turned into numbers (profile query stub)", async () => {
    const failing = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: new Error("db down") }) }) }) }) } as unknown as SupabaseClient;
    await expect(getWeeklyRecap(failing, ME, NOW)).rejects.toThrow("db down");
  });
});
