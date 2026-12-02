import { describe, expect, it } from "vitest";
import { getActivePromotionsByBookCore, getDueCheckInsCore } from "../read-core";
import { BOOK, fakeDb, LESSON, PROMOTION, USER, type Query } from "./fake-db";

const NOW = new Date("2026-12-10T18:00:00Z");
const LESSON_2 = "55555555-5555-4555-8555-555555555555";
const BOOK_2 = "66666666-6666-4666-8666-666666666666";
const PROMOTION_2 = "77777777-7777-4777-8777-777777777777";

function answer(opts: { promotions: unknown[]; lessons: unknown[]; visibleBooks: string[]; verdicts?: unknown[] }) {
  return (q: Query) => {
    if (q.table === "lesson_promotions") return { data: opts.promotions, error: null };
    if (q.table === "lessons") return { data: opts.lessons, error: null };
    if (q.table === "books") return { data: opts.visibleBooks.map((id) => ({ id })), error: null };
    if (q.table === "lesson_verdicts") return { data: opts.verdicts ?? [], error: null };
    return { data: null, error: null };
  };
}
const promo = (id: string, lesson: string, over: Record<string, unknown> = {}) => ({ id, lesson_id: lesson, accepted_text: "walk after lunch", started_at: "2026-12-01T12:00:00Z", verdict_due_at: "2026-12-04T06:00:00Z", ...over });

describe("check-ins that are due", () => {
  it("lists a due promotion with its lesson title and the start day in the person's time zone", async () => {
    const { db } = fakeDb(answer({ promotions: [promo(PROMOTION, LESSON)], lessons: [{ id: LESSON, title: "Spacing", book_id: BOOK }], visibleBooks: [BOOK] }));
    expect(await getDueCheckInsCore(db, USER, "America/Chicago", NOW)).toEqual([
      { id: PROMOTION, lessonId: LESSON, lessonTitle: "Spacing", acceptedText: "walk after lunch", startedLabel: "Tuesday, December 1", timesDeferred: 0 },
    ]);
  });

  it("asks for due, active promotions of the caller only", async () => {
    const { db, queries } = fakeDb(answer({ promotions: [promo(PROMOTION, LESSON)], lessons: [{ id: LESSON, title: "Spacing", book_id: BOOK }], visibleBooks: [BOOK] }));
    await getDueCheckInsCore(db, USER, "UTC", NOW);
    for (const q of queries) expect(q.filters).toEqual(expect.arrayContaining([["eq", "user_id", USER]]));
    const p = queries.find((q) => q.table === "lesson_promotions")!;
    expect(p.filters).toEqual(expect.arrayContaining([["is", "retired_at", null], ["lte", "verdict_due_at", NOW.toISOString()]]));
  });

  it("HIDDEN BOOKS: a hidden book's lessons do not ask for a check-in (the books are asked for with deleted_at empty)", async () => {
    const { db, queries } = fakeDb(
      answer({
        promotions: [promo(PROMOTION, LESSON), promo(PROMOTION_2, LESSON_2)],
        lessons: [{ id: LESSON, title: "Visible lesson", book_id: BOOK }, { id: LESSON_2, title: "Hidden lesson", book_id: BOOK_2 }],
        visibleBooks: [BOOK], // BOOK_2 is hidden: the books query leaves it out
      }),
    );
    const due = await getDueCheckInsCore(db, USER, "UTC", NOW);
    expect(due.map((d) => d.id)).toEqual([PROMOTION]);
    expect(queries.find((q) => q.table === "books")!.filters).toEqual(expect.arrayContaining([["is", "deleted_at", null]]));
  });

  it("'still testing' a day ago: not asked again yet; 3 local days later: asked again, with the count", async () => {
    const base = { promotions: [promo(PROMOTION, LESSON)], lessons: [{ id: LESSON, title: "Spacing", book_id: BOOK }], visibleBooks: [BOOK] };
    const recent = fakeDb(answer({ ...base, verdicts: [{ promotion_id: PROMOTION, verdict: "still_testing", verdict_at: "2026-12-09T18:00:00Z" }] }));
    expect(await getDueCheckInsCore(recent.db, USER, "UTC", NOW)).toEqual([]);
    const old = fakeDb(answer({ ...base, verdicts: [{ promotion_id: PROMOTION, verdict: "still_testing", verdict_at: "2026-12-07T18:00:00Z" }, { promotion_id: PROMOTION, verdict: "still_testing", verdict_at: "2026-12-05T18:00:00Z" }] }));
    const due = await getDueCheckInsCore(old.db, USER, "UTC", NOW);
    expect(due).toHaveLength(1);
    expect(due[0]!.timesDeferred).toBe(2);
  });

  it("nothing due: an empty list, and no further question is asked", async () => {
    const { db, queries } = fakeDb(answer({ promotions: [], lessons: [], visibleBooks: [] }));
    expect(await getDueCheckInsCore(db, USER, "UTC", NOW)).toEqual([]);
    expect(queries.map((q) => q.table)).toEqual(["lesson_promotions"]);
  });
});

describe("what is being tried in a book", () => {
  it("maps lesson id to its active promotion with the due day written in the person's time zone", async () => {
    const { db, queries } = fakeDb(answer({ promotions: [promo(PROMOTION, LESSON, { verdict_due_at: "2026-12-05T03:00:00Z" })], lessons: [], visibleBooks: [] }));
    expect(await getActivePromotionsByBookCore(db, USER, "America/Chicago", [LESSON])).toEqual({ [LESSON]: { id: PROMOTION, acceptedText: "walk after lunch", dueLabel: "Friday, December 4" } });
    expect(queries[0]!.filters).toEqual(expect.arrayContaining([["eq", "user_id", USER], ["is", "retired_at", null]]));
  });

  it("no lessons: no question at all", async () => {
    const { db, queries } = fakeDb(answer({ promotions: [], lessons: [], visibleBooks: [] }));
    expect(await getActivePromotionsByBookCore(db, USER, "UTC", [])).toEqual({});
    expect(queries).toEqual([]);
  });
});

describe("a long book", () => {
  it("SEVERAL HUNDRED lesson ids never go into the request address: the caller's active promotions are read once, without an id filter, and picked in memory", async () => {
    const lessonIds = Array.from({ length: 600 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const mine = [promo(PROMOTION, lessonIds[450]!), promo(PROMOTION_2, "99999999-9999-4999-8999-999999999999")]; // one in this book, one of another book
    const { db, queries } = fakeDb(answer({ promotions: mine, lessons: [], visibleBooks: [] }));
    const out = await getActivePromotionsByBookCore(db, USER, "UTC", lessonIds);
    expect(Object.keys(out)).toEqual([lessonIds[450]]);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.filters.some(([method]) => method === "in")).toBe(false);
    expect(JSON.stringify(queries[0]!.filters).length).toBeLessThan(500); // the request does not grow with the book
  });
});
