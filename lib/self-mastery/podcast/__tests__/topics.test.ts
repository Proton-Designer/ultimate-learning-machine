import { describe, expect, it } from "vitest";
import { LESSONS_PER_PART, NO_REAL_STRUCTURE, OTHER, WHOLE_BOOK, buildTopics, type LessonRow } from "../topics";

const lesson = (n: number, sectionId: string | null = null, active = true): LessonRow => ({ id: `l${n}`, title: `Lesson ${n}`, active, sectionId });
const part = (...ids: number[]) => ({ lessonId: `l${ids[0]}`, lessonIds: ids.map((n) => `l${n}`) });
const ids = (rows: LessonRow[]) => rows.map((r) => r.id);

describe("what a podcast is about", () => {
  it("a book with no real chapters is one topic: no section, an untitled one, or the 'nothing found' one", () => {
    for (const sections of [[], [{ id: "s", title: null }], [{ id: "s", title: "  " }], [{ id: "s", title: NO_REAL_STRUCTURE }]]) {
      const out = buildTopics([lesson(1, "s"), lesson(2)], sections, []);
      expect(out.map((t) => [t.key, t.title, ids(t.lessons)])).toEqual([[WHOLE_BOOK, "The whole book", ["l1", "l2"]]]);
    }
  });
  it("a book with chapters has one topic per chapter, in the book's order, and the rest together", () => {
    const out = buildTopics([lesson(1, "two"), lesson(2, "one"), lesson(3), lesson(4, "two"), lesson(5, "full")], [{ id: "one", title: "One" }, { id: "two", title: "Two" }, { id: "full", title: NO_REAL_STRUCTURE }], []);
    expect(out.map((t) => [t.key, t.title, ids(t.lessons)])).toEqual([["two", "Two", ["l1", "l4"]], ["one", "One", ["l2"]], [OTHER, "Other ideas", ["l3", "l5"]]]);
  });
  it("only active lessons; a book without any has no topic", () => {
    expect(ids(buildTopics([lesson(1, null, false), lesson(2)], [], [])[0]!.lessons)).toEqual(["l2"]);
    expect(buildTopics([lesson(1, null, false)], [], [])).toEqual([]);
    expect(buildTopics([], [], [])).toEqual([]);
  });
});

describe("the next part", () => {
  const book = Array.from({ length: 10 }, (_, i) => lesson(i + 1));
  it("takes the first lessons in no part, and says how many presses are left", () => {
    expect(LESSONS_PER_PART).toBe(4);
    const fresh = buildTopics(book, [], [])[0]!;
    expect([ids(fresh.next), fresh.partsLeft]).toEqual([["l1", "l2", "l3", "l4"], 3]);
    const some = buildTopics(book, [], [part(5, 6, 7, 8)])[0]!;
    expect([ids(some.next), some.partsLeft]).toEqual([["l1", "l2", "l3", "l4"], 2]);
    const gaps = buildTopics(book, [], [part(1, 2, 3, 4), part(6, 7)])[0]!;
    expect([ids(gaps.next), gaps.partsLeft]).toEqual([["l5", "l8", "l9", "l10"], 1]);
    const done = buildTopics(book, [], [part(1, 2, 3, 4), part(5, 6, 7, 8), part(9, 10)])[0]!;
    expect([done.next, done.partsLeft]).toEqual([[], 0]);
  });
  it("parts are listed in the book's order; one whose first lesson is gone stands where its others are; one with none left is not shown", () => {
    const rows = [lesson(1, null, false), lesson(2), lesson(3), lesson(4), lesson(5), lesson(6, null, false)];
    const t = buildTopics(rows, [], [part(5), part(1, 2), part(6)])[0]!;
    expect(t.parts.map((p) => p.lessonId)).toEqual(["l1", "l5"]);
    expect(ids(t.next)).toEqual(["l3", "l4"]);
  });
  it("a part belongs to the chapter of its first lesson that is still there", () => {
    const out = buildTopics([lesson(1, "one"), lesson(2, "two")], [{ id: "one", title: "One" }, { id: "two", title: "Two" }], [part(2)]);
    expect(out.map((t) => t.parts.length)).toEqual([0, 1]);
  });
});
