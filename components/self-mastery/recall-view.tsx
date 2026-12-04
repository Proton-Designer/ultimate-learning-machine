import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { PAST_SHOWN, type PastRecall, type RecallBook } from "@/lib/self-mastery/recall/store";
import { summary } from "./recall-summary";
import { RecallWriter } from "./recall-writer";

export const FAILED_WORDS = "Your recalls for this book couldn't be loaded just now. Reload to try again.";
export const NOT_REVIEW_WORDS = "This is not a review: it changes no card and no review date.";

export function when(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: timezone }).format(new Date(iso));
}

function Frame({ bookId, children }: { bookId: string; children: React.ReactNode }) {
  return (
    <PageContainer className="max-w-2xl [overflow-wrap:anywhere]">
      <Link href={`/library/${bookId}`} className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Back to the book
      </Link>
      <PageHeader title="Write what you remember" description="From memory first, then compare with the book's ideas." />
      {children}
    </PageContainer>
  );
}

export function RecallFailed({ bookId }: { bookId: string }) {
  return (
    <Frame bookId={bookId}>
      <p className="text-sm" role="alert">
        {FAILED_WORDS}
      </p>
    </Frame>
  );
}

function Past({ bookId, past, timezone }: { bookId: string; past: PastRecall[]; timezone: string }) {
  return (
    <section aria-label="Earlier recalls" className="flex min-w-0 flex-col gap-2">
      <h2 className="text-lg font-semibold">Saved recalls</h2>
      {past.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="recall-none">
          None saved for this book yet.
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {past.map((r) => (
              <li key={r.id}>
                <Link href={`/library/${bookId}/recall?r=${r.id}`} className="flex min-h-11 flex-col justify-center rounded-2xl border border-border/40 bg-card p-3 text-sm focus-visible:outline-2" data-testid="past-recall">
                  <span className="font-medium">{when(r.madeAt, timezone)}</span>
                  <span className="text-muted-foreground">{summary(r.counts)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {past.length === PAST_SHOWN ? <p className="text-xs text-muted-foreground">The newest {PAST_SHOWN} are listed.</p> : null}
        </>
      )}
    </section>
  );
}

/** The page of one book's free recall. `children` is a saved recall being compared; without it, the writing box. No idea of the book is in the box view. */
export function RecallView({ book, userId, timezone, children }: { book: RecallBook; userId: string; timezone: string; children?: React.ReactNode }) {
  return (
    <Frame bookId={book.bookId}>
      <p className="text-sm font-medium">{book.bookTitle}</p>
      {!book.available ? (
        <p className="text-sm text-muted-foreground">Free recall isn&apos;t set up on this server yet.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{NOT_REVIEW_WORDS}</p>
          {children ? (
            <>
              {children}
              <Link href={`/library/${book.bookId}/recall`} className="inline-flex min-h-11 w-fit items-center text-sm underline underline-offset-4">
                Write a new one
              </Link>
            </>
          ) : book.ideas === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="recall-no-ideas">
              This book has no ideas to compare with yet.
            </p>
          ) : (
            <RecallWriter userId={userId} bookId={book.bookId} />
          )}
          <Past bookId={book.bookId} past={book.past} timezone={timezone} />
        </>
      )}
    </Frame>
  );
}
