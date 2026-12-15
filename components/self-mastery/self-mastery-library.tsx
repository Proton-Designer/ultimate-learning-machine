import Link from "next/link";
import { BookOpen, Castle, Gauge, Headphones, Network, MessageCircleQuestion, Users, type LucideIcon } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { BookCoverChip } from "./book-cover-chip";
import { MemoryStrengthBar } from "./memory-strength-bar";
import { formatDay } from "@/lib/self-mastery/book-test/dates";
import { loadMasteredMarks } from "@/lib/self-mastery/book-test/for-book";
import { RenameBookButton } from "./rename-book-button";
import { DeleteBookButton } from "./delete-book-button";
import { RetryBookButton } from "./retry-book-button";
import { AutoRefreshWhileProcessing } from "./auto-refresh-while-processing";
import { SessionEntryCard } from "./session/session-entry-card";
import { TeachBackPanel } from "./teach-back-panel";
import { SemanticSearchPanel } from "./semantic-search-panel";
import { UploadBookDialog } from "@/components/upload/upload-book-dialog";
import { CheckInList } from "@/components/promotions/verdict-card";
import { getDueCheckIns } from "@/lib/promotions/read";
import { ImportReaderDialog } from "@/components/reader/import-reader-dialog";
import { ReadButton } from "./read-button";
import { LifeLessonDialog } from "./life-lesson-dialog";
import { WeeklyRecapCard } from "./weekly-recap-card";
import { getSelfMasteryLibrary } from "@/lib/self-mastery/get-library";
import { getWeeklyRecapForCaller } from "@/lib/self-mastery/get-weekly-recap";
import { INGESTION_UNAVAILABLE_MESSAGE, isIngestionAvailable } from "@/lib/self-mastery/ingestion-availability";
import { looksUnclaimed, processingLabel } from "@/lib/self-mastery/ingestion-stage";
import { getDueSummary } from "@/app/(app)/personal/self-mastery-session-actions";
import { contentTypeLabel, percentReadSuffix, type LibraryBook } from "@/lib/self-mastery/types";
import { LIFE_LESSONS_MARK } from "@/lib/self-mastery/life-lessons/shape";

/** What tells the two buttons beside the title apart. */
export const ADD_OR_IMPORT = "“Add a book” makes lessons and cards from it. “Import to read” keeps it for reading only.";

const STATUS_LABEL: Record<LibraryBook["status"], string> = {
  uploading: "Uploading…",
  processing: "Processing…",
  ready: "Ready",
  failed: "Couldn't process",
};

function statusLine(book: LibraryBook, now: Date): string {
  if (book.status === "ready") return "Ready";
  if (book.status === "failed") return STATUS_LABEL.failed;
  if (looksUnclaimed(book.stage, new Date(book.createdAt), now)) return "Not yet started";
  return book.status === "uploading" ? STATUS_LABEL.uploading : processingLabel(book.stage, book.progressPct);
}

/** The book to pick up again: the one read most recently that is started and not finished. */
export function continueReading(books: LibraryBook[]): LibraryBook | null {
  let best: LibraryBook | null = null;
  for (const b of books) {
    const p = b.readProgress;
    if (!b.canRead || !p || (p.pct ?? 0) >= 100) continue;
    if (!best || p.updatedAt > best.readProgress!.updatedAt) best = b;
  }
  return best;
}

function ContinueReadingCard({ book }: { book: LibraryBook }) {
  const pct = Math.max(0, Math.min(100, Math.round(book.readProgress?.pct ?? 0)));
  return (
    <section aria-labelledby="continue-heading" className="flex flex-col gap-3" data-testid="continue-reading">
      <h2 id="continue-heading" className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        Continue reading
      </h2>
      <Link href={`/read/${book.id}`} className="flex items-center gap-4 rounded-3xl bg-card p-4 transition-colors hover:bg-accent/40 focus-visible:outline-2">
        <BookCoverChip title={book.title} author={book.author} coverHue={book.coverHue} />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="line-clamp-2 text-base font-semibold [overflow-wrap:anywhere]">{book.title}</span>
          {book.author ? <span className="truncate text-sm text-muted-foreground">{book.author}</span> : null}
          <span className="h-1.5 rounded-full bg-muted" aria-hidden>
            <span className="block h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
          </span>
          <span className="text-xs text-muted-foreground">{pct}% read</span>
        </span>
      </Link>
    </section>
  );
}

const TILE_CLASS = "flex min-h-20 w-full flex-col items-center justify-center gap-1.5 rounded-2xl bg-card px-1 py-3 text-center text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-2";

/** What the library card says a book is: the person's "My life lessons" book is not a PDF. */
function kindLabel(book: LibraryBook): string | null {
  return book.readerSourceUrl === LIFE_LESSONS_MARK ? "From your life" : contentTypeLabel(book.readerSource, true, book.readerSourceUrl);
}

function ToolTile({ href, icon: Icon, label, hint, testId }: { href: string; icon: LucideIcon; label: string; hint: string; testId: string }) {
  return (
    <li>
      <Link href={href} title={hint} className={TILE_CLASS} data-testid={testId}>
        <Icon className="size-[22px] text-primary" aria-hidden />
        {label}
        <span className="sr-only">: {hint}</span>
      </Link>
    </li>
  );
}

/**
 * The library: every book with its state, the review entry card, and rename / delete / retry on each book.
 * The books come right after the review card and what is due; the other things (concept map, stories, search, ask, shared, last week) after them.
 * "Add a book" sits next to the title and in the empty library; while book processing is not running it is replaced by a plain
 * message (a button that fails is worse than none).  A book that can be opened in the reader has a Read / Continue button; "Import to read" (file, pasted text, link) sits beside
 * "Add a book" and needs no processing service. Last week's recap is worked out from the person's own reviews (weekly-recap.ts).
 */
export async function SelfMasteryLibrary() {
  const books = await getSelfMasteryLibrary();
  const dueSummary = await getDueSummary();
  const now = new Date();
  const marks = await loadMasteredMarks(books.filter((b) => b.status === "ready").map((b) => b.id));
  const canAddBooks = await isIngestionAvailable();
  const recap = books.length > 0 ? await getWeeklyRecapForCaller() : null;
  // The check-ins that are due. A failed read must not take the library down: it is said in their place.
  const checkIns = await getDueCheckIns().catch(() => null);
  const hasReady = books.some((b) => b.status === "ready");
  const continuing = continueReading(books);

  return (
    <PageContainer>
      {/* A book finishes in minutes now, so a processing card moves on its own (5 s, paused in a hidden tab). */}
      <AutoRefreshWhileProcessing active={books.some((b) => b.status === "processing" || b.status === "uploading")} />
      <PageHeader
        title="Library"
        description="Your books and what you remember from them."
        actions={
          <>
            <Button asChild size="sm" variant="outline">
              <Link href="/library/palaces/new" data-testid="build-palace-header">
                <Castle aria-hidden />
                Build a palace
              </Link>
            </Button>
            <ImportReaderDialog />
            {canAddBooks ? <UploadBookDialog /> : null}
          </>
        }
      />
      {canAddBooks ? null : (
        <p className="text-sm text-muted-foreground" role="status" data-testid="adding-unavailable">
          {INGESTION_UNAVAILABLE_MESSAGE}
        </p>
      )}

      {canAddBooks && books.length > 0 ? (
        <p className="-mt-3 max-w-prose text-xs text-muted-foreground" data-testid="add-or-import">
          {ADD_OR_IMPORT}
        </p>
      ) : null}

      <SessionEntryCard dueSummary={dueSummary} />

      {continuing ? <ContinueReadingCard book={continuing} /> : null}

      <CheckInList promotions={checkIns} />

      {marks.failed ? (
        <p className="text-sm text-muted-foreground" role="status" data-testid="mastered-marks-failed">
          Mastered marks couldn&apos;t be loaded just now. Reload to try again.
        </p>
      ) : null}

      {books.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center" data-testid="library-empty">
          <BookOpen className="size-8 text-muted-foreground/50" strokeWidth={1.5} aria-hidden />
          <p className="text-base font-medium">Your library is empty</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Books you add show up here with their lessons and how well you remember them. Once a book is added you can review it from this page, and anything you import to read opens in the reader.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ImportReaderDialog />
            {canAddBooks ? <UploadBookDialog /> : null}
          </div>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Books">
          {books.map((book) => (
            <li key={book.id} className="flex flex-col gap-3 rounded-3xl bg-card p-4 transition-colors hover:bg-accent/30">
              <Link href={`/library/${book.id}`} className="flex flex-col gap-3 rounded-md focus-visible:outline-2">
                <div className="flex items-start gap-3">
                  <BookCoverChip title={book.title} author={book.author} coverHue={book.coverHue} />
                  <div className="flex min-w-0 flex-col">
                    <span className="line-clamp-2 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{book.title}</span>
                    {book.author ? <span className="truncate text-xs text-muted-foreground">{book.author}</span> : null}
                  </div>
                </div>

                {book.status === "ready" ? (
                  <>
                    <span className="text-xs text-muted-foreground" data-testid="book-meta">
                      {kindLabel(book)} · {book.lessonCount} lesson{book.lessonCount === 1 ? "" : "s"}
                      {percentReadSuffix(book.readProgress?.pct)}
                    </span>
                    <MemoryStrengthBar value={book.memoryStrength} size="sm" />
                    {marks.mastered.has(book.id) ? (
                      <span className="text-xs font-medium text-foreground" data-testid="book-mastered-mark">
                        Mastered · {formatDay(marks.mastered.get(book.id)!, marks.timeZone)}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">{statusLine(book, now)}</span>
                )}
              </Link>
              {book.status === "failed" ? (
                <div className="flex flex-col gap-2">
                  {book.errorMessage ? (
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="book-error">
                      {book.errorMessage}
                    </p>
                  ) : null}
                  <RetryBookButton bookId={book.id} title={book.title} errorMessage={book.errorMessage} />
                </div>
              ) : null}
              <div className="flex items-center justify-end">
                {book.canRead ? <ReadButton bookId={book.id} progressPct={book.readProgress?.pct ?? null} started={book.readProgress != null} /> : null}
                <RenameBookButton bookId={book.id} title={book.title} author={book.author} />
                <DeleteBookButton bookId={book.id} title={book.title} readerOnly={false} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <nav aria-label="Library tools" className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Tools</h2>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          <li>
            {/* "Lesson from my life": a dialog, not a page; the person's own AI turns what they lived into cards */}
            <LifeLessonDialog triggerClassName={TILE_CLASS} />
          </li>
          <ToolTile href="/library/palaces" icon={Castle} label="Palaces" hint="Put ideas on places you know" testId="palaces-link" />
          {hasReady ? <ToolTile href="/library/concepts" icon={Network} label="Idea map" hint="Every idea from your books" testId="concept-map-link" /> : null}
          {hasReady ? <ToolTile href="/library/stories" icon={Headphones} label="Stories" hint="Short stories from your lessons" testId="stories-link" /> : null}
          {hasReady ? <ToolTile href="/library/ask" icon={MessageCircleQuestion} label="Ask" hint="Your AI answers from your books" testId="ask-link" /> : null}
          <ToolTile href="/library/shared" icon={Users} label="Friends" hint="Groups, shared books and points" testId="shared-link" />
          <ToolTile href="/read/speed-test" icon={Gauge} label="Speed test" hint="Find your reading speed" testId="speed-test-link" />
        </ul>
      </nav>

      {books.length > 0 ? <SemanticSearchPanel /> : null}

      {books.length > 0 ? <WeeklyRecapCard recap={recap} /> : null}

      <TeachBackPanel books={books.filter((b) => b.status === "ready").map((b) => ({ id: b.id, title: b.title }))} />
    </PageContainer>
  );
}
