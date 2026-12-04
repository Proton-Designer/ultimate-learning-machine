import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { formatWhen } from "@/lib/self-mastery/book-test/dates";
import { WAIT_HOURS } from "@/lib/self-mastery/book-test/rules";
import type { TestPage } from "@/lib/self-mastery/book-test/store";
import { MissedIdeas, TryAgain } from "./book-test-card";
import { BookTestRunner } from "./book-test-runner";

/** The test screen: the running test, or what the server decided about the newest one. */
export function BookTestView({ bookId, test, timeZone }: { bookId: string; test: TestPage; timeZone: string }) {
  const retryAt = test.kind === "result" && !test.passed ? new Date(Date.parse(test.finishedAt) + WAIT_HOURS * 3_600_000).toISOString() : null;
  return (
    <PageContainer className="max-w-2xl">
      <Link href={`/library/${bookId}`} className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Back to the book
      </Link>
      <PageHeader title="Final test" description="One question per idea. Answer from memory, then check yourself." />
      {test.kind === "running" ? (
        <BookTestRunner key={`${test.testId}:${test.answered}`} bookId={bookId} testId={test.testId} total={test.total} answered={test.answered} questions={test.questions} />
      ) : test.kind === "result" ? (
        <div className="flex flex-col items-start gap-3" data-testid="test-result" role="status">
          <h2 className="text-lg font-semibold">{test.passed ? "Passed: this book is mastered." : "Not passed yet."}</h2>
          <p className="text-sm">
            {test.right} of {test.total} rated Good or Easy. Passing takes 8 in 10.
          </p>
          {retryAt ? (
            <p className="text-sm text-muted-foreground">
              <TryAgain when={formatWhen(retryAt, timeZone)} toGo={test.toGo} />
            </p>
          ) : null}
          <MissedIdeas bookId={bookId} missed={test.missed} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{test.kind === "not_set_up" ? "Final tests aren't set up on this server yet." : "No test is running for this book. You can start one from the book's page when it is offered there."}</p>
      )}
    </PageContainer>
  );
}
