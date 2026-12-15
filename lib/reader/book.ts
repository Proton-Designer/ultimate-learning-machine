import type { DocWords } from "./doc-words";
import { minutesLeft } from "./rsvp";
import type { ReaderChapter, ReaderDoc } from "./types";

// Book mode (plain, Kindle-style reading): the pure parts. The view lays out one section at a time (a chapter, or a
// slice of a very long one) in CSS columns, one column per screen-sized page; everything here is arithmetic over that.

/** A run of blocks laid out together. Block range is [startBlock, endBlock), word range is [firstWord, endWord). */
export interface BookSection {
  startBlock: number;
  endBlock: number;
  firstWord: number;
  endWord: number;
}

/** A chapter longer than this is laid out in slices, so one page turn never re-flows a whole 100k-word paste. */
export const MAX_SECTION_WORDS = 8000;

/** Where a tap turns back: the left 35% of the page; the rest turns forward (the common case gets the bigger target). */
export const BACK_ZONE = 0.35;

/** Sections in reading order: front matter before the first chapter, then each chapter, long ones sliced at paragraphs. */
export function bookSections(doc: Pick<ReaderDoc, "blocks" | "chapters">, dw: DocWords): BookSection[] {
  // A chapter may start on an empty block (skipped by DocWords), so a boundary is "a chapter start since the last block".
  const starts = [...new Set(doc.chapters.map((c) => c.blockIndex))].filter((b) => b > 0).sort((a, b) => a - b);
  let next = 0;
  const out: BookSection[] = [];
  let cur: BookSection | null = null;
  for (let slot = 0; slot < dw.blockIds.length; slot++) {
    const id = dw.blockIds[slot];
    const first = dw.blockStarts[slot];
    const end = dw.blockStarts[slot + 1] ?? dw.words.length;
    let chapterStart = false;
    while (next < starts.length && starts[next] <= id) {
      chapterStart = true;
      next++;
    }
    if (!cur || chapterStart || first - cur.firstWord >= MAX_SECTION_WORDS) {
      if (cur) out.push(cur);
      cur = { startBlock: id, endBlock: id + 1, firstWord: first, endWord: end };
    } else {
      cur.endBlock = id + 1;
      cur.endWord = end;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Index of the section holding `wordIndex` (clamped to the first/last section). */
export function sectionIndexAt(sections: readonly BookSection[], wordIndex: number): number {
  let lo = 0;
  let hi = sections.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sections[mid].firstWord <= wordIndex) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export interface PageTarget {
  section: number;
  /** "last" = the last page of that section, known only once it has been laid out. */
  page: number | "last";
}

/** The page one turn away, crossing into the next/previous section at the edges; null at the very start/end of the book. */
export function turnPage(cur: { section: number; page: number; pageCount: number }, sectionCount: number, dir: 1 | -1): PageTarget | null {
  if (dir === 1) {
    if (cur.page + 1 < cur.pageCount) return { section: cur.section, page: cur.page + 1 };
    return cur.section + 1 < sectionCount ? { section: cur.section + 1, page: 0 } : null;
  }
  if (cur.page > 0) return { section: cur.section, page: cur.page - 1 };
  return cur.section > 0 ? { section: cur.section - 1, page: "last" } : null;
}

/** Smallest i in [lo, hi) where `pred` holds, `pred` being false then true across the range; `hi` when it never holds. */
export function firstIndexWhere(lo: number, hi: number, pred: (i: number) => boolean): number {
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Pages needed for content whose right edge sits `extent` px from the start, with columns `pageWidth` wide and `gap` apart. */
export function pageCountFor(extent: number, pageWidth: number, gap: number): number {
  if (!(pageWidth > 0) || !(extent > 0)) return 1;
  return Math.max(1, Math.ceil((extent + gap) / (pageWidth + gap) - 0.01));
}

/** The page (column) a point `x` px from the start of the columns falls on. */
export function pageOfX(x: number, pageWidth: number, gap: number): number {
  if (!(pageWidth > 0)) return 0;
  return Math.max(0, Math.floor((x + 0.5) / (pageWidth + gap)));
}

/** Character offset where the k-th word of a block's text starts (same whitespace split as tokenizeBlock). */
export function wordCharOffset(text: string, k: number): number {
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  let i = 0;
  let last = 0;
  while ((m = re.exec(text)) !== null) {
    if (i === k) return m.index;
    last = m.index;
    i++;
  }
  return last;
}

/** Whole minutes to the end of the chapter holding `index` (the book's end when there are no chapters). */
export function minutesLeftInChapter(chapters: Pick<ReaderChapter, "firstWord">[], totalWords: number, index: number, wpm: number): number {
  const next = chapters.find((c) => c.firstWord > index);
  return minutesLeft(next ? next.firstWord : totalWords, index, wpm);
}
