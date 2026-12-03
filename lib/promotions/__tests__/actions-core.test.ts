import { describe, expect, it } from "vitest";
import { ALREADY_ANSWERED, ANSWERED_ELSEWHERE, NO_ACTION_MESSAGE, NO_REASON_MESSAGE, answerId, promoteLessonCore, recordVerdictCore } from "../actions-core";
import { BOOK, fakeDb, LESSON, PROMOTION, USER, type Query } from "./fake-db";

const NOW = new Date("2026-12-03T04:30:00Z"); // still the 2nd for someone in Chicago

/** A lesson that exists and belongs to a visible book, an insert that works. */
function okAnswer(over: { lesson?: unknown; insert?: { data: unknown; error: unknown }; promotion?: unknown; verdictInsert?: { data: unknown; error: unknown }; saved?: unknown[]; savedError?: unknown; after?: unknown } = {}) {
  return (q: Query) => {
    if (q.table === "lessons") return { data: "lesson" in over ? over.lesson : { id: LESSON, books: { deleted_at: null } }, error: null };
    if (q.table === "lesson_promotions" && q.op === "insert") return over.insert ?? { data: { id: PROMOTION }, error: null };
    if (q.table === "lesson_promotions") return { data: "promotion" in over ? over.promotion : { id: PROMOTION, retired_at: null }, error: null };
    if (q.table === "lesson_verdicts" && q.op === "insert") return over.verdictInsert ?? { data: { id: "v1" }, error: null };
    // the read after a clash of ids asks for one answer by its id; the read before it, for all of this promotion's
    if (q.table === "lesson_verdicts" && q.filters.some(([, column]) => column === "id")) return { data: over.after ?? null, error: null };
    if (q.table === "lesson_verdicts") return { data: over.savedError ? null : (over.saved ?? []), error: over.savedError ?? null };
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
    expect(await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "  ignored  ", answered: 0 })).toEqual({ verdictId: "v1" });
    expect(queries.find((q) => q.table === "lesson_promotions")!.filters).toEqual(expect.arrayContaining([["eq", "id", PROMOTION], ["eq", "user_id", USER]]));
    const insert = queries.find((q) => q.table === "lesson_verdicts" && q.op === "insert")!;
    expect(insert.row).toEqual({ id: answerId(USER, PROMOTION, 0), user_id: USER, promotion_id: PROMOTION, verdict: "adopted", reason: "ignored" }); // what happened is kept with every answer
  });

  it("'didn't stick' needs a reason, asked for before anything is read or written", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "abandoned", reason: "   ", answered: 0 })).rejects.toThrow(NO_REASON_MESSAGE);
    expect(queries).toEqual([]);
  });

  it("'didn't stick' keeps the trimmed reason", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "abandoned", reason: "  too slow  ", answered: 0 });
    expect(queries.find((q) => q.table === "lesson_verdicts" && q.op === "insert")!.row!.reason).toBe("too slow");
  });

  it("'still testing' is saved and does not need a reason", async () => {
    const { db, queries } = fakeDb(okAnswer());
    await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "still_testing", reason: "", answered: 0 });
    expect(queries.find((q) => q.table === "lesson_verdicts" && q.op === "insert")!.row).toMatchObject({ verdict: "still_testing", reason: null });
  });

  it("A FINAL ANSWER IS SAVED ONCE: an ended promotion says so plainly and nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ promotion: { id: PROMOTION, retired_at: "2026-12-04T00:00:00Z" } }));
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 })).rejects.toThrow(ALREADY_ANSWERED);
    expect(queries.some((q) => q.op === "insert")).toBe(false);
    expect(ALREADY_ANSWERED).toMatch(/can't be changed/);
  });

  it("when the database's own rule wins a race (55000), the same plain sentence is shown", async () => {
    const { db } = fakeDb(okAnswer({ verdictInsert: { data: null, error: { code: "55000", message: "lesson_verdicts: promotion ... was retired" } } }));
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 })).rejects.toThrow(ALREADY_ANSWERED);
  });

  it("another person's promotion (or one that is gone) is refused as not there, and nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ promotion: null }));
    await expect(recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 })).rejects.toThrow(/isn't there any more/);
    expect(queries.some((q) => q.table === "lesson_verdicts")).toBe(false);
  });

  it("no database text ever reaches the person", async () => {
    const { db } = fakeDb(okAnswer({ verdictInsert: { data: null, error: { code: "XX000", message: "SECRET lesson_verdicts internals" } } }));
    const err = await recordVerdictCore(db, USER, { promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 }).catch((e: Error) => e);
    expect((err as Error).message).toBe("Something went wrong. Nothing was saved. Please try again.");
  });
});

describe("one answer to a check-in is saved once", () => {
  const first = answerId(USER, PROMOTION, 0);
  const still = { promotionId: PROMOTION, verdict: "still_testing" as const, reason: "went fine", answered: 0 };
  const inserts = (queries: Query[]) => queries.filter((q) => q.op === "insert");

  it("the id is a uuid, the same for the same answer of the same person and promotion, different for the next one", () => {
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(answerId(USER, PROMOTION, 0)).toBe(first);
    expect(new Set([first, answerId(USER, PROMOTION, 1), answerId(USER, LESSON, 0), answerId(LESSON, PROMOTION, 0)]).size).toBe(4);
  });
  it("what happened is trimmed and kept with 'still testing' too; the earlier answers are read as the caller's own", async () => {
    const { db, queries } = fakeDb(okAnswer({ saved: [{ id: "old", verdict: "still_testing", reason: null }] }));
    await recordVerdictCore(db, USER, { ...still, reason: "  went fine ", answered: 1 });
    expect(inserts(queries)[0]!.row).toMatchObject({ id: answerId(USER, PROMOTION, 1), reason: "went fine" });
    expect(queries.find((q) => q.table === "lesson_verdicts" && q.op === "select")!.filters).toEqual(expect.arrayContaining([["eq", "user_id", USER], ["eq", "promotion_id", PROMOTION]]));
  });
  it("the same answer sent again (its reply was lost) is called saved, and nothing is written; also when it was the final one", async () => {
    const again = fakeDb(okAnswer({ saved: [{ id: first, verdict: "still_testing", reason: "went fine" }] }));
    expect(await recordVerdictCore(again.db, USER, still)).toEqual({ verdictId: first });
    expect(inserts(again.queries)).toEqual([]);
    const final = fakeDb(okAnswer({ promotion: { id: PROMOTION, retired_at: "2026-12-04T00:00:00Z" }, saved: [{ id: first, verdict: "adopted", reason: null }] }));
    expect(await recordVerdictCore(final.db, USER, { ...still, verdict: "adopted", reason: "" })).toEqual({ verdictId: first });
  });
  it.each<[string, unknown[], number]>([
    ["another answer to the same check-in", [{ id: first, verdict: "still_testing", reason: "something else" }], 0],
    ["the same words under another button", [{ id: first, verdict: "adopted", reason: "went fine" }], 0],
    ["an answer saved under another id since the screen was drawn", [{ id: "old", verdict: "still_testing", reason: null }], 0],
    ["fewer answers than the screen claims", [], 3],
  ])("%s: nothing is written, and it is said", async (_name, saved, answered) => {
    const { db, queries } = fakeDb(okAnswer({ saved }));
    await expect(recordVerdictCore(db, USER, { ...still, answered })).rejects.toThrow(ANSWERED_ELSEWHERE);
    expect(inserts(queries)).toEqual([]);
  });
  it("two requests at the very same moment: the table's key lets one in; the other is told the truth", async () => {
    const clash = { data: null, error: { code: "23505", message: "duplicate key" } };
    const same = fakeDb(okAnswer({ verdictInsert: clash, after: { verdict: "still_testing", reason: "went fine" } }));
    expect(await recordVerdictCore(same.db, USER, still)).toEqual({ verdictId: first });
    expect(same.queries.at(-1)!.filters).toEqual(expect.arrayContaining([["eq", "user_id", USER], ["eq", "id", first]]));
    for (const after of [{ verdict: "adopted", reason: null }, null]) {
      await expect(recordVerdictCore(fakeDb(okAnswer({ verdictInsert: clash, after })).db, USER, still)).rejects.toThrow(ANSWERED_ELSEWHERE);
    }
  });
  it("earlier answers that cannot be read: nothing is written", async () => {
    const { db, queries } = fakeDb(okAnswer({ savedError: { code: "XX000", message: "SECRET" } }));
    await expect(recordVerdictCore(db, USER, still)).rejects.toThrow("Something went wrong. Nothing was saved. Please try again.");
    expect(inserts(queries)).toEqual([]);
  });
});

void BOOK;
