// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CLEAN_PASSES, QUESTIONS_PER_PASS, makeQuiz, shuffle } from "../house-quiz";
import { CURRENT_HOUSE, placeNames } from "../house";

/** A seeded random source, so every run draws the same questions. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const names = placeNames(CURRENT_HOUSE);

describe("the house quiz", () => {
  it("a pass is 10 questions from the 19 pairs, no pair twice; two clean passes in a row are needed", () => {
    expect(names).toHaveLength(20);
    expect([QUESTIONS_PER_PASS, CLEAN_PASSES]).toEqual([10, 2]);
    const quiz = makeQuiz(names, seeded(1));
    expect(quiz).toHaveLength(10);
    expect(new Set(quiz.map((q) => q.place)).size).toBe(10);
    // never the last place: nothing comes after it
    expect(quiz.some((q) => q.place === names[19])).toBe(false);
  });

  it("each question: the answer is the next place; four different choices, the answer among them, never the place asked", () => {
    for (const seed of [1, 2, 3, 42, 999]) {
      for (const q of makeQuiz(names, seeded(seed))) {
        expect(q.answer).toBe(names[names.indexOf(q.place) + 1]);
        expect(q.choices).toHaveLength(4);
        expect(new Set(q.choices).size).toBe(4);
        expect(q.choices).toContain(q.answer);
        expect(q.choices).not.toContain(q.place);
        for (const c of q.choices) expect(names).toContain(c);
      }
    }
  });

  it("the same random source draws the same quiz; another draws another", () => {
    expect(makeQuiz(names, seeded(7))).toEqual(makeQuiz(names, seeded(7)));
    expect(makeQuiz(names, seeded(7))).not.toEqual(makeQuiz(names, seeded(8)));
  });

  it("over many passes every pair is asked, and the answer is not always in the same spot", () => {
    const random = seeded(5);
    const asked = new Set<string>();
    const spots = new Set<number>();
    for (let i = 0; i < 30; i++) {
      for (const q of makeQuiz(names, random)) {
        asked.add(q.place);
        spots.add(q.choices.indexOf(q.answer));
      }
    }
    expect(asked.size).toBe(19);
    expect(spots.size).toBe(4);
  });

  it("asks at most as many questions as there are pairs; too few places is refused", () => {
    expect(makeQuiz(["a", "b", "c", "d", "e"], seeded(1))).toHaveLength(4);
    expect(() => makeQuiz(["a", "b", "c"], seeded(1))).toThrow(/at least 4/);
  });

  it("shuffle keeps every item and leaves the input alone", () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(input, seeded(3));
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
    // a source that returns 1 (out of range) still stays inside the list
    expect(shuffle(input, () => 1).sort()).toEqual(input);
  });
});
