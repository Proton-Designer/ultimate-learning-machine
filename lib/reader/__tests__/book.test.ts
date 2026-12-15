import { describe, expect, it } from "vitest";
import {
  bookSections,
  firstIndexWhere,
  MAX_SECTION_WORDS,
  minutesLeftInChapter,
  pageCountFor,
  pageOfX,
  sectionIndexAt,
  turnPage,
  wordCharOffset,
} from "../book";
import { buildDocWords } from "../doc-words";
import { SAMPLE_DOC } from "../__fixtures__/sample-doc";
import type { ReaderBlock, ReaderChapter } from "../types";

function docOf(blocks: { kind?: "p" | "h"; text: string }[], chapterBlocks: number[] = []) {
  let w = 0;
  const bs: ReaderBlock[] = blocks.map((b) => {
    const block = { kind: b.kind ?? "p", text: b.text, firstWord: w };
    w += b.text.split(/\s+/).filter(Boolean).length;
    return block;
  });
  const chapters: ReaderChapter[] = chapterBlocks.map((i) => ({ title: `C${i}`, blockIndex: i, firstWord: bs[i].firstWord }));
  return { blocks: bs, chapters };
}

describe("bookSections", () => {
  it("one section per chapter of the sample book, covering every word once", () => {
    const dw = buildDocWords(SAMPLE_DOC);
    const s = bookSections(SAMPLE_DOC, dw);
    expect(s).toHaveLength(SAMPLE_DOC.chapters.length);
    expect(s.map((x) => x.firstWord)).toEqual(SAMPLE_DOC.chapters.map((c) => c.firstWord));
    expect(s[0].firstWord).toBe(0);
    expect(s.at(-1)!.endWord).toBe(dw.words.length);
    for (let i = 1; i < s.length; i++) expect(s[i].firstWord).toBe(s[i - 1].endWord);
  });

  it("front matter before the first chapter is its own section; a chapter starting on an empty block still splits", () => {
    const doc = docOf([{ text: "Imprint page" }, { kind: "h", text: "" }, { text: "Chapter one text" }, { text: "More" }], [1]);
    const s = bookSections(doc, buildDocWords(doc));
    expect(s.map((x) => [x.startBlock, x.endBlock, x.firstWord, x.endWord])).toEqual([
      [0, 1, 0, 2],
      [2, 4, 2, 6],
    ]);
  });

  it("no chapters: one section, sliced at a paragraph once it passes the size cap", () => {
    const para = Array.from({ length: 1000 }, () => "w").join(" ");
    const doc = docOf(Array.from({ length: 20 }, () => ({ text: para })));
    const s = bookSections(doc, buildDocWords(doc));
    expect(s.length).toBeGreaterThan(1);
    for (const x of s) expect(x.endWord - x.firstWord).toBeLessThanOrEqual(MAX_SECTION_WORDS + 1000);
    expect(s.at(-1)!.endWord).toBe(20_000);
  });

  it("an empty document has no sections", () => {
    const doc = docOf([]);
    expect(bookSections(doc, buildDocWords(doc))).toEqual([]);
  });
});

describe("page arithmetic", () => {
  const sections = [
    { startBlock: 0, endBlock: 2, firstWord: 0, endWord: 100 },
    { startBlock: 2, endBlock: 5, firstWord: 100, endWord: 300 },
  ];

  it("sectionIndexAt finds the section of a word, clamped at both ends", () => {
    expect(sectionIndexAt(sections, 0)).toBe(0);
    expect(sectionIndexAt(sections, 99)).toBe(0);
    expect(sectionIndexAt(sections, 100)).toBe(1);
    expect(sectionIndexAt(sections, 10_000)).toBe(1);
  });

  it("turnPage moves within a section, crosses into the next/previous one, and stops at the ends of the book", () => {
    expect(turnPage({ section: 0, page: 0, pageCount: 3 }, 2, 1)).toEqual({ section: 0, page: 1 });
    expect(turnPage({ section: 0, page: 2, pageCount: 3 }, 2, 1)).toEqual({ section: 1, page: 0 });
    expect(turnPage({ section: 1, page: 4, pageCount: 5 }, 2, 1)).toBeNull();
    expect(turnPage({ section: 1, page: 2, pageCount: 5 }, 2, -1)).toEqual({ section: 1, page: 1 });
    expect(turnPage({ section: 1, page: 0, pageCount: 5 }, 2, -1)).toEqual({ section: 0, page: "last" });
    expect(turnPage({ section: 0, page: 0, pageCount: 5 }, 2, -1)).toBeNull();
  });

  it("pageCountFor and pageOfX agree with a column layout (width 300, gap 50)", () => {
    expect(pageCountFor(0, 300, 50)).toBe(1);
    expect(pageCountFor(300, 300, 50)).toBe(1);
    expect(pageCountFor(650, 300, 50)).toBe(2);
    expect(pageCountFor(1000, 300, 50)).toBe(3);
    expect(pageCountFor(500, 0, 50)).toBe(1); // not laid out yet
    expect(pageOfX(0, 300, 50)).toBe(0);
    expect(pageOfX(299, 300, 50)).toBe(0);
    expect(pageOfX(350, 300, 50)).toBe(1);
    expect(pageOfX(349.6, 300, 50)).toBe(1); // sub-pixel left edge of the next column
    expect(pageOfX(720, 300, 50)).toBe(2);
    expect(pageOfX(720, 0, 50)).toBe(0);
  });

  it("firstIndexWhere is a lower bound over a false-then-true predicate", () => {
    expect(firstIndexWhere(0, 10, (i) => i >= 7)).toBe(7);
    expect(firstIndexWhere(0, 10, () => true)).toBe(0);
    expect(firstIndexWhere(0, 10, () => false)).toBe(10);
    expect(firstIndexWhere(5, 5, () => true)).toBe(5);
  });

  it("wordCharOffset finds where each word starts, whatever the spacing", () => {
    const text = "  One two\n three";
    expect(wordCharOffset(text, 0)).toBe(2);
    expect(wordCharOffset(text, 1)).toBe(6);
    expect(wordCharOffset(text, 2)).toBe(11);
    expect(wordCharOffset(text, 9)).toBe(11);
  });

  it("minutesLeftInChapter counts to the next chapter, or the end of the book", () => {
    const chapters = [{ firstWord: 0 }, { firstWord: 1001 }];
    expect(minutesLeftInChapter(chapters, 5000, 0, 250)).toBe(4);
    expect(minutesLeftInChapter(chapters, 5000, 1000, 250)).toBe(0);
    expect(minutesLeftInChapter(chapters, 5000, 1001, 250)).toBe(16);
    expect(minutesLeftInChapter([], 501, 0, 250)).toBe(2);
  });
});
