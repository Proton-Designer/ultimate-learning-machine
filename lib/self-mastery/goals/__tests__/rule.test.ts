import { describe, expect, it } from "vitest";
import { cleanGoal, GOAL_MAX, pointsByGoal, type BookXpRows } from "../rule";

describe("cleanGoal", () => {
  it("one line without outer spaces; nothing, too much or no text is none", () => {
    expect(cleanGoal("  My \n charisma ")).toBe("My charisma");
    expect(cleanGoal("x".repeat(GOAL_MAX))).toHaveLength(GOAL_MAX);
    for (const bad of ["", "   ", "x".repeat(GOAL_MAX + 1), 5, null]) expect(cleanGoal(bad)).toBeNull();
  });
});

describe("pointsByGoal", () => {
  const at = "2026-12-03T12:00:00Z";
  const rows: BookXpRows = {
    recalls: [{ cardId: "c1", bookId: "b1", at }, { cardId: "c2", bookId: "b2", at }, { cardId: "c3", bookId: "b3", at }],
    remembered: [{ lessonId: "l1", bookId: "b1", at }],
    applied: [{ lessonId: "l1", bookId: "b2", at }],
    passed: [{ bookId: "b3", at }],
  };
  it("a goal has the points of its books only; same words in other capitals are one goal; most points first", () => {
    const got = pointsByGoal([{ bookId: "b2", goal: "calm" }, { bookId: "b1", goal: "Calm" }, { bookId: "b3", goal: "Charisma" }], rows, "UTC", new Date(at));
    expect(got.map((g) => [g.goal, g.books, g.xp.total])).toEqual([["Charisma", 1, 110], ["Calm", 2, 75]]);
    expect(got[1]!.xp).toMatchObject({ recall: 20, freeRecall: 5, applied: 50, tests: 0 });
  });
  it("a goal without points is shown with none; no goals, nothing", () => {
    expect(pointsByGoal([{ bookId: "b9", goal: "New" }], rows, "UTC", new Date(at))[0]!.xp.total).toBe(0);
    expect(pointsByGoal([], rows, "UTC", new Date(at))).toEqual([]);
  });
});
