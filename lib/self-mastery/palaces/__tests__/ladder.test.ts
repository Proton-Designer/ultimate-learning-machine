import { describe, expect, it } from "vitest";
import { RUNG_WAIT_MS, dueWords, isDue, nextRung } from "../ladder";

const now = new Date("2026-12-05T12:00:00Z");
const after = (ms: number) => new Date(now.getTime() + ms);
const MIN = 60_000;
const DAY = 86_400_000;
const clean = { mode: "recall", total: 10, missed: 0 } as const;

describe("the review ladder", () => {
  it("has the book's ten waits", () => {
    expect(RUNG_WAIT_MS.slice(1).map((ms) => ms / MIN)).toEqual([10, 60, 1440, 3 * 1440, 7 * 1440, 14 * 1440, 21 * 1440, 28 * 1440, 60 * 1440, 90 * 1440]);
  });

  it("the first learning walk puts it on rung 1, due in 10 minutes; later learning walks change nothing", () => {
    expect(nextRung(0, { mode: "learn" }, now)).toEqual({ step: 1, dueAt: after(10 * MIN) });
    expect(nextRung(4, { mode: "learn" }, now)).toBeNull();
  });

  it("a clean recall climbs one rung at a time, every rung, and stays at the top", () => {
    const seen: number[] = [];
    let step = 1;
    for (let i = 0; i < 11; i++) {
      const r = nextRung(step, clean, now)!;
      expect(r.dueAt).toEqual(after(RUNG_WAIT_MS[r.step]!));
      seen.push(r.step);
      step = r.step;
    }
    expect(seen).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10]);
  });

  it("some missed (up to half): same rung, due after that rung's wait", () => {
    expect(nextRung(6, { mode: "recall", total: 10, missed: 1 }, now)).toEqual({ step: 6, dueAt: after(14 * DAY) });
    expect(nextRung(6, { mode: "recall", total: 10, missed: 5 }, now)).toEqual({ step: 6, dueAt: after(14 * DAY) });
  });

  it("more than half missed: back to 1 day; below that it stays where it is", () => {
    expect(nextRung(9, { mode: "recall", total: 10, missed: 6 }, now)).toEqual({ step: 3, dueAt: after(DAY) });
    expect(nextRung(2, { mode: "recall", total: 3, missed: 3 }, now)).toEqual({ step: 2, dueAt: after(60 * MIN) });
  });

  it("a recall before any learning walk counts from rung 1; odd steps are held in range", () => {
    expect(nextRung(0, clean, now)?.step).toBe(2);
    expect(nextRung(0, { mode: "recall", total: 4, missed: 4 }, now)?.step).toBe(1);
    expect(nextRung(99, clean, now)?.step).toBe(10);
  });
});

describe("saying when it is due", () => {
  it("in words", () => {
    expect(dueWords(null, now)).toBeNull();
    expect(dueWords(now.toISOString(), now)).toBe("due now");
    expect(dueWords(after(-DAY).toISOString(), now)).toBe("due now");
    expect(dueWords(after(10 * MIN).toISOString(), now)).toBe("due in 10 minutes");
    expect(dueWords(after(30_000).toISOString(), now)).toBe("due in 1 minute");
    expect(dueWords(after(60 * MIN).toISOString(), now)).toBe("due in 1 hour");
    expect(dueWords(after(3 * DAY).toISOString(), now)).toBe("due in 3 days");
    expect(dueWords("not a date", now)).toBeNull();
  });
  it("due or not", () => {
    expect(isDue(null, now)).toBe(false);
    expect(isDue(now.toISOString(), now)).toBe(true);
    expect(isDue(after(1).toISOString(), now)).toBe(false);
  });
});
