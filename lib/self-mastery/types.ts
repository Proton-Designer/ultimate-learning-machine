// Row and view types for the learning tables (`books`, `lessons`, `cards`, `card_states`, `source_chunks`). They are written by
// hand to match the schema; once `lib/supabase/database.types.ts` is regenerated from it they can be swapped for the generated
// ones, which should be close to a no-op.
import { linkLabel } from "./sources/origin";

export type BookStatus = "uploading" | "processing" | "ready" | "failed";

export type IngestStage =
  | "queued"
  | "extracting_text"
  | "parsing_structure"
  | "chunking"
  | "embedding"
  | "extracting_lessons"
  | "merging"
  // Sits between merging and generating_cards. It must stay in this list: without it
  // bucketIngestStage's switch silently falls through to `undefined` for any book
  // sitting in this stage (a real book can take ~13 minutes here). See
  // ingestion-progress.ts's header for why books.stage is not trusted as the live position.
  | "verifying_grounding"
  | "generating_cards"
  | "finalizing"
  | "done"
  | "failed";

// The DB enum, confirmed via \dT+ evidence_strength — NOT packages/design's
// stale "strong_research_base" spelling (ULM lead: type off the DB, don't
// inherit that drift).
export type EvidenceStrength = "author_anecdote" | "single_study" | "strong_research";

export type FsrsCardState = "new" | "learning" | "review" | "relearning";

export type ReaderStatus = "none" | "preparing" | "ready" | "failed";

export interface ReadProgress {
  wordIndex: number;
  pct: number | null;
  updatedAt: string;
}

/** Whether the reader can open a book: its document exists, or it can be built lazily (original file or stored text). */
/** The link behind a "link" import, only if it is a plain http(s) URL (never javascript:, data:, file: ...). */
export function safeOriginalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function canOpenInReader(b: { readerStatus: string; status: BookStatus; hasFile: boolean }): boolean {
  if (b.readerStatus === "ready") return true;
  if (b.readerStatus !== "none") return false;
  return b.status === "ready" || b.hasFile;
}

export function toReadProgress(
  pos: { word_index: number; client_updated_at: string } | undefined,
  wordCount: number | null
): ReadProgress | null {
  if (!pos) return null;
  return {
    wordIndex: pos.word_index,
    pct: wordCount && wordCount > 0 ? Math.min(100, Math.round((pos.word_index / wordCount) * 100)) : null,
    updatedAt: pos.client_updated_at,
  };
}

export interface LibraryBook {
  id: string;
  title: string;
  author: string | null;
  status: BookStatus;
  stage: IngestStage;
  progressPct: number;
  lessonCount: number;
  coverHue: number | null;
  createdAt: string;
  readyAt: string | null;
  errorMessage: string | null;
  /** Mean FSRS retrievability across every card in the book, 0 if none reviewed yet. Never fabricated. */
  memoryStrength: number;
  /** READER. 'reader' = a reader-only book (imported to read; no lessons/cards, never ingested). */
  ingestionMode: string;
  readerStatus: ReaderStatus;
  readerWordCount: number | null;
  /** books.reader_source, null for a book that was never imported into the reader. */
  readerSource: string | null;
  /** books.reader_source_url: tells a web page from a YouTube video or a podcast. */
  readerSourceUrl?: string | null;
  /** True when the focus reader can open this book now (document built, or it can be built lazily). */
  canRead: boolean;
  /** Bookmark, null until the book has been opened in the reader. pct is null when the word count is unknown. */
  readProgress: ReadProgress | null;
}

export interface LessonCardState {
  cardId: string;
  promptType: "free_recall" | "application" | "cloze" | "why";
  /** The card's question, shown in "Manage cards" so the person knows which card they delete. */
  prompt?: string;
  /** Paused cards (an adopted idea's, say) are never asked in review. */
  paused?: boolean;
  state: FsrsCardState;
  stability: number | null;
  lastReviewAt: string | null;
}

export interface BookDetailLesson {
  id: string;
  title: string;
  coreClaim: string | null;
  mechanism: string | null;
  actionTemplate: string | null;
  /** The short example the AI wrote with this idea's questions; absent when there is none (or it couldn't be read). */
  aiExample?: string;
  evidenceStrength: EvidenceStrength | null;
  provenanceQuote: string;
  pageRef: number | null;
  /** For a transcript with times: the time its quote is said ("2:05"). Such a book has no pages. */
  timePlace?: string | null;
  sourceChunkId: string | null;
  /**
   * Real chapter/section heading, or null. Sourced from `book_sections.title`
   * via `lessons.section_id` — never synthesized. Null covers three distinct
   * cases get-book-detail.ts collapses on purpose: no section_id at all (a
   * chunk with no detected section), a section row with no title, and the
   * "Full Book" sentinel `parseStructure` writes when neither the PDF's own
   * outline nor the heading heuristic found any real structure. That last
   * case is the load-bearing one — "Full Book" is an honest description of
   * "nothing detected," not a chapter, and showing it as though it were one
   * would be exactly the fabricated "Ch. 7" `provenance-quote.tsx`'s prior
   * ruling existed to prevent.
   */
  sectionTitle: string | null;
  /** Mean FSRS retrievability across this lesson's own cards — same formula, same live data as the book-level number, just a narrower slice. */
  memoryStrength: number;
  cards: LessonCardState[];
}

export interface BookDetail {
  id: string;
  title: string;
  author: string | null;
  status: BookStatus;
  stage: IngestStage;
  progressPct: number;
  errorMessage: string | null;
  createdAt: string;
  readyAt: string | null;
  memoryStrength: number;
  ingestionMode: string;
  readerStatus: ReaderStatus;
  readerWordCount: number | null;
  /** The page a link import came from (http/https only), for "Open original". */
  sourceUrl: string | null;
  canRead: boolean;
  readProgress: ReadProgress | null;
  lessons: BookDetailLesson[];
  /** Lessons the person hid ("Not useful"): not in `lessons`, and their cards count nowhere on the page. Shown folded, with Restore. Missing = none. */
  hiddenLessons?: { id: string; title: string }[];
  /** True when the pipeline has been claimed (not `looksUnclaimed`) but
   * hasn't advanced in over STALLED_THRESHOLD_MS -- "claimed but stopped
   * moving," distinct from "genuinely slow" or "never picked up." Derived
   * from ingestion_jobs.updated_at (bumped by every claim/advance/fail),
   * never fabricated: false whenever there is no job row to check, or the
   * book is done/failed/ready. See get-book-detail.ts. */
  looksStalled: boolean;
  /** Set only while a connected agent (not the owner's own key) is doing this book's model steps: how many of the current stage's steps are done. */
  agentWork: import("./agent-book-progress").AgentBookProgress | null;
}

/** What kind of thing a library item is, or null when it is not known. */
export function contentTypeLabel(readerSource: string | null | undefined, hasFile = false, sourceUrl?: string | null): string | null {
  switch (readerSource) {
    case "pdf":
      return "PDF";
    case "epub":
      return "EPUB";
    case "url":
      return linkLabel(sourceUrl);
    case "paste":
      return "Pasted text";
    case "text":
      return "Text file";
    default:
      // A book uploaded for lessons has no reader_source but is always a PDF file.
      return hasFile ? "PDF" : null;
  }
}

/** " · 42% read" for a card line; nothing when there is no progress yet (a bookmark at word 0 is 0%, not "0% read"). */
export function percentReadSuffix(pct: number | null | undefined): string {
  return pct && pct > 0 ? ` · ${pct}% read` : "";
}
