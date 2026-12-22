import { describe, expect, it } from "vitest";
import { LINE_MAX_CHARS, linesOf, NOTES_MARK, PART_CHARS, PART_LINES, partsOf, quoteFromNotes } from "../lines";

describe("notes as lines", () => {
  it("bullets, numbers, ticks and empty lines go; the words stay", () => {
    expect(linesOf("- Start small\r\n\r\n2. Stack habits\n * [x] Track   it\n---\n• 1% better")).toEqual(["Start small", "Stack habits", "Track it", "1% better"]);
  });
  it("a long voice note is cut at sentence ends, or between words, and no word is lost", () => {
    const spoken = Array.from({ length: 60 }, (_, i) => `This is thought number ${i}.`).join(" ");
    const running = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
    for (const text of [spoken, running]) {
      const lines = linesOf(text);
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.every((l) => l.length <= LINE_MAX_CHARS)).toBe(true);
      expect(lines.join(" ")).toBe(text);
    }
    expect(linesOf(spoken).every((l) => l.endsWith("."))).toBe(true);
    expect(linesOf("x".repeat(LINE_MAX_CHARS * 2 + 5)).join("")).toHaveLength(LINE_MAX_CHARS * 2 + 5);
  });
  it("parts hold every line once, in order, within the limits, and split the same way again", () => {
    const notes = Array.from({ length: 30 }, (_, i) => `Point ${i} ${"about it ".repeat(i)}`).join("\n");
    const parts = partsOf(notes);
    expect(parts.flat()).toEqual(linesOf(notes));
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(PART_LINES);
      expect(p.join("").length).toBeLessThanOrEqual(PART_CHARS);
      expect(linesOf(p.join("\n"))).toEqual(p);
    }
    expect(partsOf(" \n-\n")).toEqual([]);
  });
  it("tells the person's words from the book's", () => {
    expect(quoteFromNotes(`${NOTES_MARK}Start small`)).toBe("Start small");
    expect(quoteFromNotes("Start small")).toBeNull();
  });
});
