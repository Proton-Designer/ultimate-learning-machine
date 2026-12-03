import { describe, expect, it } from "vitest";
import { byNeed, judge, LOOK_BACK, type Answer, type Verdict } from "../rule";

/** `ago` in hours before 2026-12-10 12:00 UTC. */
const at = (ago: number) => new Date(Date.parse("2026-12-10T12:00:00Z") - ago * 3_600_000).toISOString();
const a = (ago: number, rating: number, sure = false, cardId = `c${ago}`): Answer => ({ cardId, rating, sure, at: at(ago) });

describe("which ideas are listed", () => {
  it("two misses among the last five answers list it; one does not", () => {
    expect(judge([a(1, 1)], "UTC")).toBeNull();
    expect(judge([a(1, 1), a(30, 3), a(60, 3)], "UTC")).toBeNull();
    expect(judge([a(1, 1), a(30, 1)], "UTC")).toMatchObject({ misses: 2, sureMiss: false, lastMissAt: at(1), missedCardId: "c1", wellSinceMiss: false });
  });

  it("only the five newest answers count, in whatever order they come", () => {
    expect(LOOK_BACK).toBe(5);
    const hard = [a(10, 2), a(20, 2), a(30, 2), a(40, 2)];
    // the second miss is the sixth newest: not counted
    expect(judge([a(50, 1), a(1, 1), ...hard], "UTC")).toBeNull();
    // ... and the fifth newest is
    expect(judge([a(35, 1), a(1, 1), ...hard.slice(0, 3)], "UTC")).toMatchObject({ misses: 2 });
    expect(judge([...hard.slice(0, 3), a(1, 1), a(35, 1)].reverse(), "UTC")).toMatchObject({ misses: 2, lastMissAt: at(1) });
  });

  it("one miss after saying Sure is enough; Sure on a good answer or an old miss is not", () => {
    expect(judge([a(1, 1, true)], "UTC")).toMatchObject({ misses: 1, sureMiss: true });
    expect(judge([a(1, 3, true), a(30, 1)], "UTC")).toBeNull();
    expect(judge([a(1, 2), a(2, 2), a(3, 2), a(4, 2), a(5, 2), a(6, 1, true)], "UTC")).toBeNull();
    expect(judge([a(1, 2, true)], "UTC")).toBeNull();
    // Sure on a Hard answer that nothing takes off, beside one miss that was not sure
    expect(judge([a(1, 2, true), a(30, 1)], "UTC")).toBeNull();
  });

  it("leaves when answered Good or Easy on a LATER day than the newest miss; not the same day, and not with Hard", () => {
    const misses = [a(30, 1), a(50, 1)]; // newest miss: 2026-12-09 06:00 UTC
    expect(judge([...misses, a(1, 3)], "UTC")).toBeNull();
    expect(judge([...misses, a(1, 4)], "UTC")).toBeNull();
    expect(judge([...misses, a(1, 2)], "UTC")).toMatchObject({ wellSinceMiss: false });
    expect(judge([...misses, a(29, 3)], "UTC")).toMatchObject({ misses: 2, wellSinceMiss: true });
    // well on a later day, then missed again: listed again, as the old miss is still among the five
    expect(judge([...misses, a(20, 3), a(1, 1)], "UTC")).toMatchObject({ misses: 3, lastMissAt: at(1) });
  });

  it("a good answer BEFORE the miss, on whatever day, does not take it off", () => {
    expect(judge([a(1, 1), a(2, 1), a(100, 4)], "UTC")).toMatchObject({ misses: 2, wellSinceMiss: false });
  });

  it("the day is the person's own: the same two moments are one day in one zone and two in another", () => {
    // miss 2026-12-09 23:00 UTC, good 2026-12-10 01:00 UTC
    const answers = [a(13, 1), a(40, 1), a(11, 3)];
    expect(judge(answers, "UTC")).toBeNull();
    expect(judge(answers, "America/Chicago")).toMatchObject({ wellSinceMiss: true }); // 17:00 and 19:00 on the 9th
  });

  it("the drill card is the newest miss's card", () => {
    expect(judge([a(30, 1, false, "old"), a(2, 3, false, "good"), a(10, 1, false, "new")], "UTC")).toMatchObject({ missedCardId: "new" });
  });
});

describe("which come first", () => {
  const v = (misses: number, ago: number, wellSinceMiss = false): Verdict => ({ misses, sureMiss: false, lastMissAt: at(ago), missedCardId: "x", wellSinceMiss });
  it("not yet answered well first, then most missed, then most recent", () => {
    const list = [v(5, 1, true), v(2, 1), v(3, 50), v(2, 30), v(3, 2)];
    expect([...list].sort(byNeed)).toEqual([v(3, 2), v(3, 50), v(2, 1), v(2, 30), v(5, 1, true)]);
  });
});
