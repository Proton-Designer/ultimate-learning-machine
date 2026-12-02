import { describe, expect, it } from "vitest";
import { ALREADY_ANSWERED, NO_ACTION_MESSAGE, NO_REASON_MESSAGE, promoteLessonCore, recordVerdictCore } from "../actions-core";
import { BOOK, fakeDb, LESSON, PROMOTION, USER, type Query } from "./fake-db";

const NOW = new Date("2026-12-03T04:30:00Z"); // still the 2nd for someone in Chicago

/** A lesson that exists and belongs to a visible book, an insert that works. */
function okAnswer(over: { lesson?: unknown; insert?: { data: unknown; error: unknown }; promotion?: unknown; verdictInsert?: { data: unknown; error: unknown } } = {}) {
  return (q: Query) => {
    if (q.table === "lessons") return { data: "lesson" in over ? over.lesson : { id: LESSON, books: { deleted_at: null } }, error: null };
    if (q.table === "lesson_promotions" && q.op === "insert") return over.insert ?? { data: { id: PROMOTION }, error: null };
    if (q.table === "lesson_promotions") return { data: "promotion" in over ? over.promotion : { id: PROMOTION, retired_at: null }, error: null };
    if (q.table === "lesson_verdicts") return over.verdictInsert ?? { data: { id: "v1" }, error: null };
    return { data: null, error: null };
  };
}

describe("starting to try a lesson", () => {
  it("writes the person's own text with a check-in time set HERE: 3 days on, at local midnight (never the table's 30-day default)", async () => {
    const { db, queries } = fakeDb(okAnswer());
    expect(await promoteLessonCore(db, USER, "America/Chicago", { lessonId: LESSON, acceptedText: "  walk after lunch  " }, NOW)).toEqual({ promotionId: PROMOTION });
    const insert = queries.find((q) => q.op === "insert")!;
    expect(insert.table).toBe("lesson_promotions");
    expect(insert.row).toEqual({ user_id: USER, lesson_id: LESSON, accepted_text: "walk after lunch", verdict_due_at: "2026-12-05T06:00:00.000Z" });
  });

  it("the check-in time follows the person's own time zone", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await promoteLessonCore(db, USER, "Asia/Tokyo", { lessonId: LESSON, acceptedText: "x" }, NOW);
    expect(queries.find((q) => q.op === "insert")!.row!.verdict_due_at).toBe("2026-12-05T15:00:00.000Z");
  });

  it("empty text is refused before anything is read or written", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await expect(promoteLessonCore(db, USER, "UTC", { lessonId: LESSON, acceptedText: "   " }, NOW)).rejects.toThrow(NO_ACTION_MESSAGE);
    expect(queries).toEqual([]);
  });

  it("the lesson must be the caller's own and active: the lookup filters on the caller and on active", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await promoteLessonCore(db, USER, "UTC", { lessonId: LESSON, acceptedText: "x" }, NOW);
    const lookup = queries.find((q) => q.table === "lessons")!;
    expect(lookup.filters).toEqual(expect.arrayContaining([["eq", "id", LESSON], ["eq", "user_id", USER], ["eq", "status", "active"]]));
  });

  it("a lesson that is not there (another person's, or gone) is refused and nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ lesson: null }));
    await expect(promoteLessonCore(db, USER, "UTC", { lessonId: LESSON, acceptedText: "x" }, NOW)).rejects.toThrow(/isn't there any more/);
    expect(queries.some((q) => q.op === "insert")).toBe(false);
  });

  it("A HIDDEN BOOK: no promotion can be started from a lesson of a hidden book, and nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ lesson: { id: LESSON, books: { deleted_at: "2026-12-01T00:00:00Z" } } }));
    await expect(promoteLessonCore(db, USER, "UTC", { lessonId: LESSON, acceptedText: "x" }, NOW)).rejects.toThrow(/book is hidden/);
    expect(queries.some((q) => q.op === "insert")).toBe(false);
    // the lookup joins the book (inner), so a lesson without a visible book row would not be found either
    expect(queries.find((q) => q.table === "lessons")!.select).toContain("books!inner(deleted_at)");
  });

  it("a second promotion for the same lesson says so plainly (the database's one-active-per-lesson rule)", async () => {
    const { db } = fakeDb(okAnswer({ insert: { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint lesson_promotions_active_per_lesson" } } }));
    await expect(promoteLessonCore(db, USER, "UTC", { lessonId: LESSON, acceptedText: "x" }, NOW)).rejects.toThrow("You're already trying this lesson. Give that run its answer first.");
  });

  it("no database text ever reaches the person", async () => {
    const { db } = fakeDb(okAnswer({ insert: { data: null, error: { code: "XX000", message: "SECRET internal detail table lesson_promotions" } } }));
    const err = await promoteLessonCore(db, USER, "UTC", { lessonId: LESSON, acceptedText: "x" }, NOW).catch((e: Error) => e);
    expect((err as Error).message).toBe("Something went wrong. Nothing was saved. Please try again.");
    expect((err as Error).message).not.toMatch(/SECRET|lesson_promotions/);
  });
});

describe("saying whether it worked", () => {
  it("saves 'adopted' once, for a promotion of the caller (the read filters on the caller)", async () => {
    const { db, queries } = fakeDb(okAnswer());
    expect(await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "  ignored  " })).toEqual({ verdictId: "v1" });
    expect(queries.find((q) => q.table === "lesson_promotions")!.filters).toEqual(expect.arrayContaining([["eq", "id", PROMOTION], ["eq", "user_id", USER]]));
    const insert = queries.find((q) => q.table === "lesson_verdicts")!;
    expect(insert.row).toEqual({ user_id: USER, promotion_id: PROMOTION, verdict: "adopted", reason: null }); // a reason is only kept for 'abandoned'
  });

  it("'didn't stick' needs a reason, asked for before anything is read or written", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "abandoned", reason: "   " })).rejects.toThrow(NO_REASON_MESSAGE);
    expect(queries).toEqual([]);
  });

  it("'didn't stick' keeps the trimmed reason", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "abandoned", reason: "  too slow  " });
    expect(queries.find((q) => q.table === "lesson_verdicts")!.row!.reason).toBe("too slow");
  });

  it("'still testing' is saved and does not need a reason", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "still_testing", reason: "" });
    expect(queries.find((q) => q.table === "lesson_verdicts")!.row).toMatchObject({ verdict: "still_testing", reason: null });
  });

  it("A FINAL ANSWER IS SAVED ONCE: an ended promotion says so plainly and nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ promotion: { id: PROMOTION, retired_at: "2026-12-04T00:00:00Z" } }));
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "" })).rejects.toThrow(ALREADY_ANSWERED);
    expect(queries.some((q) => q.table === "lesson_verdicts")).toBe(false);
    expect(ALREADY_ANSWERED).toMatch(/can't be changed/);
  });

  it("when the database's own rule wins a race (55000), the same plain sentence is shown", async () => {
    const { db } = fakeDb(okAnswer({ verdictInsert: { data: null, error: { code: "55000", message: "lesson_verdicts: promotion ... was retired" } } }));
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "" })).rejects.toThrow(ALREADY_ANSWERED);
  });

  it("another person's promotion (or one that is gone) is refused as not there, and nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ promotion: null }));
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "" })).rejects.toThrow(/isn't there any more/);
    expect(queries.some((q) => q.table === "lesson_verdicts")).toBe(false);
  });

  it("no database text ever reaches the person", async () => {
    const { db } = fakeDb(okAnswer({ verdictInsert: { data: null, error: { code: "XX000", message: "SECRET lesson_verdicts internals" } } }));
    const err = await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "" }).catch((e: Error) => e);
    expect((err as Error).message).toBe("Something went wrong. Nothing was saved. Please try again.");
  });
});

void BOOK;
