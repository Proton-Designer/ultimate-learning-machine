import { describe, expect, it } from "vitest";
import { XP_APPLIED, XP_FREE_RECALL, XP_RECALL, XP_TEST, xpOf, type XpRows } from "../rule";

const none: XpRows = { recalls: [], remembered: [], applied: [], passed: [] };
const now = new Date("2026-12-03T18:00:00Z");
const tz = "America/Chicago";

describe("xpOf", () => {
  it("no rows, no points", () => {
    expect(xpOf(none, tz, now)).toEqual({ total: 0, week: 0, recall: 0, freeRecall: 0, applied: 0, tests: 0 });
  });

  it("a card counts once a local day: again the same day nothing, the next day again", () => {
    const recalls = [
      { cardId: "c1", at: "2026-12-03T06:30:00Z" }, // Dec 3, 00:30 in Chicago
      { cardId: "c1", at: "2026-12-03T17:00:00Z" }, // Dec 3 too
      { cardId: "c1", at: "2026-12-03T05:30:00Z" }, // Dec 2, 23:30 in Chicago
      { cardId: "c2", at: "2026-12-03T17:00:00Z" },
    ];
    expect(xpOf({ ...none, recalls }, tz, now).recall).toBe(3 * XP_RECALL);
  });

  it("an idea remembered in two recalls of one day counts once", () => {
    const remembered = [{ lessonId: "l1", at: "2026-12-03T15:00:00Z" }, { lessonId: "l1", at: "2026-12-03T16:00:00Z" }, { lessonId: "l2", at: "2026-12-03T16:00:00Z" }];
    expect(xpOf({ ...none, remembered }, tz, now).freeRecall).toBe(2 * XP_FREE_RECALL);
  });

  it("applying a lesson and passing a book count once, whenever they happened, on their first time", () => {
    const x = xpOf(
      {
        ...none,
        applied: [{ lessonId: "l1", at: "2026-12-03T15:00:00Z" }, { lessonId: "l1", at: "2026-10-01T15:00:00Z" }],
        passed: [{ bookId: "b1", at: "2026-12-02T15:00:00Z" }, { bookId: "b1", at: "2026-12-03T15:00:00Z" }],
      },
      tz,
      now,
    );
    expect(x).toMatchObject({ applied: XP_APPLIED, tests: XP_TEST, total: XP_APPLIED + XP_TEST, week: XP_TEST });
  });

  it("the last seven local days: today and six before, the seventh before not", () => {
    const at = (iso: string) => xpOf({ ...none, recalls: [{ cardId: "c", at: iso }] }, tz, now).week;
    expect(at("2026-11-27T06:00:00Z")).toBe(XP_RECALL); // Nov 27, midnight in Chicago
    expect(at("2026-11-27T05:59:00Z")).toBe(0); // Nov 26
  });
});
