import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import type { FinishedBook } from "@/lib/self-mastery/two-authors/books";
import { TwoAuthorsForm } from "./two-authors-form";

export const FAILED_WORDS = "Your books couldn't be loaded just now. Reload to try again.";
export const NO_KEY_WORDS = "This needs your own AI key.";

/** `books` null: the read failed (never "no books"). */
export function TwoAuthorsView({ books, noKey }: { books: FinishedBook[] | null; noKey: boolean }) {
  return (
    <PageContainer className="max-w-2xl [overflow-wrap:anywhere]">
      <Link href="/library/concepts" className="-mb-2 inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Concept map
      </Link>
      <PageHeader title="Two books on one problem" description="How would each of two authors handle it? Your own AI answers from the ideas of each book." />
      {books === null ? (
        <p role="alert" className="text-sm">
          {FAILED_WORDS}
        </p>
      ) : books.length < 2 ? (
        <p className="text-sm" data-testid="two-too-few">
          This needs two finished books with ideas. You have {books.length}.
        </p>
      ) : (
        <>
          {noKey ? (
            <p className="text-sm" data-testid="two-no-key">
              {NO_KEY_WORDS}{" "}
              <Link href="/settings" className="inline-flex min-h-11 items-center underline underline-offset-4">
                Add one in Settings
              </Link>
            </p>
          ) : null}
          <TwoAuthorsForm books={books} noKey={noKey} />
        </>
      )}
    </PageContainer>
  );
}
