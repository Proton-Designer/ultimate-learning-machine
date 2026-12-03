// What a book's podcast is about: its chapters when the saved lessons name real ones (no new reading of the file), else the whole book. And which lessons the
// next part would cover. Pure.

export const LESSONS_PER_PART = 4;
/** The honest "no structure found" section title book processing writes; never shown as a chapter. */
export const NO_REAL_STRUCTURE = "Full Book";
export const WHOLE_BOOK = "book";
export const OTHER = "other";

export interface LessonRow {
  id: string;
  title: string;
  active: boolean;
  sectionId: string | null;
}
export interface SectionRow {
  id: string;
  title: string | null;
}
export interface SavedPart {
  lessonId: string;
  lessonIds: string[];
}
export interface Topic<P extends SavedPart> {
  key: string;
  title: string;
  /** Active lessons of the topic, in the book's order. */
  lessons: LessonRow[];
  /** Saved parts, in the book's order of their lessons. */
  parts: P[];
  /** The lessons the next press would cover: the first ones in no saved part. */
  next: LessonRow[];
  /** Presses (and requests) still needed to cover every lesson of the topic. */
  partsLeft: number;
}

/** `lessons` come in the book's order. A part whose lessons are all gone or rejected is not shown. */
export function buildTopics<P extends SavedPart>(lessons: readonly LessonRow[], sections: readonly SectionRow[], saved: readonly P[]): Topic<P>[] {
  const chapter = new Map(sections.flatMap((s) => (s.title?.trim() && s.title.trim() !== NO_REAL_STRUCTURE ? [[s.id, s.title.trim()] as const] : [])));
  const active = lessons.filter((l) => l.active);
  const hasChapters = active.some((l) => l.sectionId !== null && chapter.has(l.sectionId));
  const keyOf = (l: LessonRow) => (!hasChapters ? WHOLE_BOOK : l.sectionId !== null && chapter.has(l.sectionId) ? l.sectionId : OTHER);
  const titleOf = (key: string) => (key === WHOLE_BOOK ? "The whole book" : key === OTHER ? "Other ideas" : chapter.get(key)!);

  const topics = new Map<string, LessonRow[]>();
  for (const l of active) topics.set(keyOf(l), [...(topics.get(keyOf(l)) ?? []), l]);
  const place = new Map(active.map((l, i) => [l.id, i]));
  const covered = new Set(saved.flatMap((p) => p.lessonIds));
  /** The place of the first lesson of a part that is still there. */
  const first = (p: P) => p.lessonIds.map((id) => place.get(id)).find((n) => n !== undefined);

  return [...topics].map(([key, own]) => {
    const parts = saved
      .flatMap((p) => {
        const at = first(p);
        return at !== undefined && keyOf(active[at]!) === key ? [{ p, at }] : [];
      })
      .sort((x, y) => x.at - y.at)
      .map((x) => x.p);
    const waiting = own.filter((l) => !covered.has(l.id));
    return { key, title: titleOf(key), lessons: own, parts, next: waiting.slice(0, LESSONS_PER_PART), partsLeft: Math.ceil(waiting.length / LESSONS_PER_PART) };
  });
}
