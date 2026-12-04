/** The `?at=` word index of a reader link, or null for anything that isn't a whole non-negative number (empty included: Number("") is 0). */
export function parseStartAt(param: string | string[] | undefined): number | null {
  const text = (Array.isArray(param) ? param[0] : param)?.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** An edition's own pages before the book begins (Standard Ebooks and others): not where reading starts. The chapter list keeps them. */
const FRONT_MATTER = /^(imprint|colophon|uncopyright|copyright( page)?|title ?page|(table of )?contents)$/i;
const isFrontMatter = (title: string) => FRONT_MATTER.test(title.replace(/\s+/g, " ").trim().replace(/[.:]$/, ""));

/** Where a book is opened the first time: when it begins with such pages, the first chapter that isn't one; otherwise its first word. */
export function firstReadingWord(chapters: readonly { title: string; firstWord: number }[]): number {
  if (!chapters[0] || !isFrontMatter(chapters[0].title)) return 0;
  return chapters.find((c) => !isFrontMatter(c.title))?.firstWord ?? 0;
}
