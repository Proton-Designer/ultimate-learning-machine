import { describe, expect, it } from "vitest";
import { firstReadingWord, parseStartAt } from "../start-at";

describe("parseStartAt", () => {
  it("accepts whole non-negative numbers, including 0 and the first of repeated params", () => {
    expect(parseStartAt("0")).toBe(0);
    expect(parseStartAt("1200")).toBe(1200);
    expect(parseStartAt(["5", "9"])).toBe(5);
  });
  it("empty, blank, missing, negative, fractional and junk all mean no jump (positive control: '0' above is a jump)", () => {
    for (const v of ["", "  ", undefined, "-3", "1.5", "abc", "1e3x", []]) expect(parseStartAt(v as string | undefined), String(v)).toBeNull();
  });
});

describe("where a book opens the first time", () => {
  const of = (...titles: string[]) => titles.map((title, i) => ({ title, firstWord: i * 100 }));
  it("past the edition's own pages, to the first chapter that is the book", () => {
    expect(firstReadingWord(of("Imprint", "Introduction", "Chapter 1", "Colophon"))).toBe(100);
    expect(firstReadingWord(of("Titlepage", " Imprint ", "Table of Contents", "Copyright page", "Preface"))).toBe(400);
  });
  it("a book that begins with itself opens at its first word, whatever comes later", () => {
    expect(firstReadingWord(of("Introduction", "Imprint", "One"))).toBe(0);
    expect(firstReadingWord(of("Contents of a Life", "Two"))).toBe(0);
    expect(firstReadingWord([])).toBe(0);
  });
  it("nothing but such pages: the first word", () => {
    expect(firstReadingWord(of("Imprint", "Colophon", "Uncopyright"))).toBe(0);
  });
});
