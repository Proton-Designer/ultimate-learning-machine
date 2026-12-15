// @vitest-environment node
import { describe, expect, it } from "vitest";
import { holds, lessonSlide, sentencesOf, SAY_EXAMPLE, SAY_QUOTE } from "../slide";

describe("lessonSlide: an idea card as sentences, in the order they are read aloud", () => {
  it("title (read as a sentence), idea, why, action, then the quote and the example after their cues", () => {
    const slide = lessonSlide({ title: "Space it", idea: "One. Two!", why: "Because.", action: null, quote: "Book words.", example: "A baker." });
    expect(slide.parts.map((p) => p.part)).toEqual(["title", "idea", "why", "quoteCue", "quote", "exampleCue", "example"]);
    expect(sentencesOf(slide, "title").map((s) => s.text)).toEqual(["Space it."]);
    expect(sentencesOf(slide, "idea").map((s) => s.text)).toEqual(["One.", "Two!"]);
    expect(sentencesOf(slide, "quoteCue").map((s) => s.text)).toEqual([SAY_QUOTE]);
    expect(sentencesOf(slide, "exampleCue").map((s) => s.text)).toEqual([SAY_EXAMPLE]);
    expect(sentencesOf(slide, "action")).toEqual([]);
  });
  it("the sentences cover the spoken words exactly, one after another", () => {
    const slide = lessonSlide({ title: "T", idea: "a b. c d e", why: "f." });
    const all = slide.parts.flatMap((p) => p.sentences);
    expect(all[0]!.start).toBe(0);
    for (let i = 1; i < all.length; i++) expect(all[i]!.start).toBe(all[i - 1]!.end);
    expect(all.at(-1)!.end).toBe(slide.words.words.length);
    expect(holds(all[1]!, all[1]!.start)).toBe(true);
    expect(holds(all[1]!, null)).toBe(false);
  });
  it("a title that already ends a sentence is not given a second stop; empty parts are left out", () => {
    const slide = lessonSlide({ title: "Why?", idea: "  ", why: null, action: "" });
    expect(slide.parts.map((p) => p.part)).toEqual(["title"]);
    expect(sentencesOf(slide, "title")[0]!.text).toBe("Why?");
  });
});
