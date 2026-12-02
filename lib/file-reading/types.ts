/** Shapes shared by every file reader (PDF, EPUB, text). Pure, no I/O. */

export interface ExtractedPage {
  page: number;
  text: string;
}

export interface OutlineEntry {
  title: string;
  /** 1-indexed page number the outline entry points to, if resolvable. */
  page: number | null;
  level: number;
}
