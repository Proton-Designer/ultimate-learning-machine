import { describe, expect, it } from "vitest";
import { LESSONS_PER_PART, NO_REAL_STRUCTURE, OTHER, WHOLE_BOOK, buildTopics, inBookOrder, type LessonRow } from "../topics";

const lesson = (n: number, sectionId: string | null = null, active = true): LessonRow => ({ id: `l${n}`, title: `Lesson ${n}`, active, sectionId });
const part = (...ids: number[]) => ({ lessonId: `l${ids[0]}`, lessonIds: ids.map((n) => `l${n}`) });
const ids = (rows: LessonRow[]) => rows.map((r) => r.id);

describe("what a podcast is about", () => {
  it("a book with no real chapters is one topic: no section, an untitled one, or the 'nothing found' one", () => {
    for (const sections of [[], [{ id: "s", title: null, sortOrder: 0 }], [{ id: "s", title: "  ", sortOrder: 0 }], [{ id: "s", title: NO_REAL_STRUCTURE, sortOrder: 0 }]]) {
      const out = buildTopics([lesson(1, "s"), lesson(2)], sections, []);
      expect(out.map((t) => [t.key, t.title, ids(t.lessons)])).toEqual([[WHOLE_BOOK, "The whole book", ["l1", "l2"]]]);
    }
  });
  it("a book with chapters has one topic per chapter, in the chapters' own order, and the rest together, last", () => {
    const out = buildTopics([lesson(1, "two"), lesson(2, "one"), lesson(3), lesson(4, "two"), lesson(5, "full")], [{ id: "one", title: "One", sortOrder: 1 }, { id: "two", title: "Two", sortOrder: 2 }, { id: "full", title: NO_REAL_STRUCTURE, sortOrder: 0 }], []);
    // a lesson of chapter two comes first among the lessons: the chapters still stand in their own order
    expect(out.map((t) => [t.key, t.title, ids(t.lessons)])).toEqual([["one", "One", ["l2"]], ["two", "Two", ["l1", "l4"]], [OTHER, "Other ideas", ["l3", "l5"]]]);
  });
  it("only active lessons; a book without any has no topic", () => {
    expect(ids(buildTopics([lesson(1, null, false), lesson(2)], [], [])[0]!.lessons)).toEqual(["l2"]);
    expect(buildTopics([lesson(1, null, false)], [], [])).toEqual([]);
    expect(buildTopics([], [], [])).toEqual([]);
  });
});

describe("the order of a book", () => {
  const at = (id: string, passage: number | null, page: number | null, rank: number | null) => ({ id, passage, page, rank });
  it("follows the passage, then the page; the order the lessons were picked in only breaks a tie", () => {
    const rows = [at("picked-first", 9, 90, 1), at("middle", 4, 40, 2), at("start", 0, 1, 3)];
    expect(inBookOrder(rows).map((r) => r.id)).toEqual(["start", "middle", "picked-first"]);
    expect(inBookOrder([at("b", 1, 7, 1), at("a", 1, 3, 2)]).map((r) => r.id)).toEqual(["a", "b"]);
    expect(inBookOrder([at("b", 1, null, 2), at("a", 1, null, 1)]).map((r) => r.id)).toEqual(["a", "b"]);
    expect(inBookOrder([at("b", 1, 1, 1), at("a", 1, 1, 1)]).map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("what has no known passage or page comes after what has one", () => {
    expect(inBookOrder([at("lost", null, 1, 1), at("found", 50, null, 9)]).map((r) => r.id)).toEqual(["found", "lost"]);
    expect(inBookOrder([at("no-page", 1, null, 1), at("page", 1, 80, 9)]).map((r) => r.id)).toEqual(["page", "no-page"]);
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
    const out = buildTopics([lesson(1, "one"), lesson(2, "two")], [{ id: "one", title: "One", sortOrder: 1 }, { id: "two", title: "Two", sortOrder: 2 }], [part(2)]);
    expect(out.map((t) => t.parts.length)).toEqual([0, 1]);
  });
});
