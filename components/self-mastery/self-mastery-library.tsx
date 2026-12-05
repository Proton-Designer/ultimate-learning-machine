import Link from "next/link";
import { BookOpen, Castle, Headphones, Network, MessageCircleQuestion, Users } from "lucide-react";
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
import { WeeklyRecapCard } from "./weekly-recap-card";
import { getSelfMasteryLibrary } from "@/lib/self-mastery/get-library";
import { getWeeklyRecapForCaller } from "@/lib/self-mastery/get-weekly-recap";
import { INGESTION_UNAVAILABLE_MESSAGE, isIngestionAvailable } from "@/lib/self-mastery/ingestion-availability";
import { looksUnclaimed, processingLabel } from "@/lib/self-mastery/ingestion-stage";
import { getDueSummary } from "@/app/(app)/personal/self-mastery-session-actions";
import { contentTypeLabel, percentReadSuffix, type LibraryBook } from "@/lib/self-mastery/types";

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
            <li key={book.id} className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border">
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
                      {contentTypeLabel(book.readerSource, true, book.readerSourceUrl)} · {book.lessonCount} lesson{book.lessonCount === 1 ? "" : "s"}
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

      {books.some((b) => b.status === "ready") ? (
        <Link href="/library/concepts" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="concept-map-link">
          <Network className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-foreground">Concept map</span>
            <span className="text-xs text-muted-foreground">Every idea from your books in one list.</span>
          </span>
        </Link>
      ) : null}

      {books.some((b) => b.status === "ready") ? (
        <Link href="/library/stories" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="stories-link">
          <Headphones className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-foreground">Stories</span>
            <span className="text-xs text-muted-foreground">Listen to short stories made from your lessons.</span>
          </span>
        </Link>
      ) : null}

      <Link href="/library/palaces" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="palaces-link">
        <Castle className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium text-foreground">Memory palaces</span>
          <span className="text-xs text-muted-foreground">Put ideas or your own lists on places you know, then walk them.</span>
        </span>
      </Link>

      {books.length > 0 ? <SemanticSearchPanel /> : null}

      {books.some((b) => b.status === "ready") ? (
        <Link href="/library/ask" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="ask-link">
          <MessageCircleQuestion className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-foreground">Ask your library</span>
            <span className="text-xs text-muted-foreground">Your AI answers from your books and names the passage.</span>
          </span>
        </Link>
      ) : null}

      <Link href="/library/shared" className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="shared-link">
        <Users className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium text-foreground">Shared library</span>
          <span className="text-xs text-muted-foreground">Share books&apos; main ideas and points in a group you make or join.</span>
        </span>
      </Link>

      {books.length > 0 ? <WeeklyRecapCard recap={recap} /> : null}

      <TeachBackPanel books={books.filter((b) => b.status === "ready").map((b) => ({ id: b.id, title: b.title }))} />
    </PageContainer>
  );
}
