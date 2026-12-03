import { describe, expect, it } from "vitest";
import { RAW_PART_MAX_CHARS, actionOver, actionPart, cueOver, cuePart, fromBookAction, planSentence } from "../plan";

describe("a plan as one sentence", () => {
  it("joins the two parts; words the form already says are not said twice", () => {
    expect(planSentence("a meeting ends", "write the next step")).toBe("If a meeting ends, I'll write the next step.");
    expect(planSentence("  If a meeting\n ends, ", " I'll write the next step. ")).toBe("If a meeting ends, I'll write the next step.");
    expect(planSentence("when Sam asks.", "I’ll say no!")).toBe("If Sam asks, I'll say no!");
    expect(planSentence("it rains", "then I will stay in;")).toBe("If it rains, I'll stay in.");
    expect(planSentence("it rains", 'say "not today."')).toBe('If it rains, I\'ll say "not today."');
  });
  it("a word that only begins like those stays", () => {
    expect([cuePart("iffy weather"), cuePart("whenever it rains")]).toEqual(["iffy weather", "whenever it rains"]);
    expect(actionPart("illustrate it")).toBe("illustrate it");
    expect(actionPart("Then walk")).toBe("Then walk");
  });
  it("one part missing: no sentence", () => {
    for (const [cue, action] of [["", "walk"], ["lunch", ""], ["   ", "walk"], ["if", "walk"], ["lunch", "I'll"], ["lunch", ", ; "]]) expect(planSentence(cue!, action!)).toBe("");
  });
});

describe("how long a part may be", () => {
  it("is measured on the part as it will be saved", () => {
    expect([cueOver(`When ${"c".repeat(300)}...`), cueOver(`When ${"c".repeat(301)}`)]).toEqual([0, 1]);
    expect([actionOver(`then I will ${"w".repeat(700)} , `), actionOver("w".repeat(705))]).toEqual([0, 5]);
  });
  it("a raw text too long to be looked into is too long", () => {
    expect(cueOver(`c${" ".repeat(RAW_PART_MAX_CHARS - 1)}`)).toBe(0);
    expect(cueOver(`c${" ".repeat(RAW_PART_MAX_CHARS)}`)).toBe(RAW_PART_MAX_CHARS + 1 - 300);
    expect(actionOver("w".repeat(RAW_PART_MAX_CHARS + 1))).toBe(RAW_PART_MAX_CHARS + 1 - 700);
  });
});

describe("filled in from the book's action", () => {
  it.each<[string, string, string]>([
    ["When a meeting ends, write down the next step.", "a meeting ends", "write down the next step."],
    ["If you feel rushed, then Pause for one breath.", "you feel rushed", "pause for one breath."],
    ["if the price comes up, I'll name it once", "the price comes up", "name it once"],
    ["Write one line after lunch.", "", "write one line after lunch."],
    ["A short walk helps.", "", "a short walk helps."],
    ["I keep a list.", "", "I keep a list."],
    ["AI drafts first; you edit.", "", "AI drafts first; you edit."],
    ["Before a call, write the goal.", "", "before a call, write the goal."],
    ["When in doubt. Wait, then ask.", "", "when in doubt. Wait, then ask."],
    ["  ", "", ""],
  ])("%s", (book, cue, action) => {
    expect(fromBookAction(book)).toEqual({ cue, action });
  });
});
