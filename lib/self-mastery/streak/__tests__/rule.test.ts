import { describe, expect, it } from "vitest";
import { streakOf } from "../rule";

const d = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
const on = (days: number[], today: number) => streakOf(days.map(d), d(today));

describe("streakOf", () => {
  it("nothing answered: no streak", () => {
    expect(streakOf([], d(3))).toEqual({ days: 0, longest: 0, today: false, freezeNeeded: false, freezeReady: true });
  });
  it("days in a row, repeats and any order; today not yet answered keeps it", () => {
    expect(on([3, 1, 2, 2], 3)).toMatchObject({ days: 3, longest: 3, today: true });
    expect(on([1, 2, 3], 4)).toMatchObject({ days: 3, today: false, freezeNeeded: false, freezeReady: true });
  });
  it("one missed day is covered from the start and is not counted", () => {
    expect(on([1, 2, 4], 4)).toMatchObject({ days: 3, freezeReady: false });
  });
  it("yesterday missed: kept today if the freeze is ready, gone tomorrow", () => {
    expect(on([1, 2], 4)).toMatchObject({ days: 2, freezeNeeded: true, freezeReady: true });
    expect(on([1, 2], 5)).toMatchObject({ days: 0, longest: 2, freezeNeeded: false });
  });
  it("two missed days in a row end it", () => {
    expect(on([1, 2, 5], 5)).toMatchObject({ days: 1, longest: 2 });
  });
  it("a second missed day within seven days of the first ends it; from the seventh day on it is covered", () => {
    expect(on([1, 3, 4, 5, 6, 7, 9], 9)).toMatchObject({ days: 1, longest: 6 }); // missed 2 and 8: six days apart
    expect(on([1, 3, 4, 5, 6, 7, 8, 10], 10)).toMatchObject({ days: 8 }); // missed 2 and 9: seven days apart
  });
  it("a used freeze does not save yesterday", () => {
    expect(on([1, 3], 5)).toMatchObject({ days: 0, freezeNeeded: false });
  });
  it("the freeze is said to be ready only when it would cover the next missed day", () => {
    expect(on([1, 3, 4, 5, 6, 7], 7).freezeReady).toBe(false); // the next day to miss is 8
    expect(on([1, 3, 4, 5, 6, 7, 8], 8).freezeReady).toBe(true); // the next day to miss is 9
  });
  it("a new streak has its freeze again", () => {
    expect(on([1, 3, 20, 22], 22)).toMatchObject({ days: 2 });
  });
  it("over a month's end, and days after today are not counted", () => {
    expect(streakOf(["2026-11-30", "2026-12-01", "2026-12-09"], "2026-12-01")).toMatchObject({ days: 2, longest: 2 });
  });
});
