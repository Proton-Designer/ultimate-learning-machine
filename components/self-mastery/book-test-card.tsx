import Link from "next/link";
import { Trophy } from "lucide-react";
import { formatDay, formatWhen } from "@/lib/self-mastery/book-test/dates";
import type { BookTestForBook } from "@/lib/self-mastery/book-test/for-book";
import { MIN_IDEAS, WAIT_HOURS } from "@/lib/self-mastery/book-test/rules";
import type { MissedIdea } from "@/lib/self-mastery/book-test/store";
import { StartTestButton } from "./start-test-button";

export const LEARNED_MEANS = "An idea counts as learned when you last rated one of its questions Good or Easy.";
export const howItWorks = (questions: number) =>
  `${questions} questions from this book, one per idea, in random order. Answer from memory, look at the answer, then rate yourself. You pass with at least 8 in 10 rated Good or Easy.`;
export const COUNTS_AS_REVIEW = `Each answer counts as a review and moves that card's next date. If you don't pass, you can try again after ${WAIT_HOURS} hours if enough ideas are learned then: a missed one may need reviewing first.`;

/** When another try can start. The wait alone is not enough: a missed idea stops counting as learned until one of its questions is rated Good or Easy again. */
export function TryAgain({ when, toGo }: { when: string; toGo?: number }) {
  const at = <span className="font-medium">{when}</span>;
  return toGo ? (
    <>
      From {at} you can try again, once enough ideas are learned: {toGo} more to go. Review the missed ones first.
    </>
  ) : (
    <>
      You can try again from {at} if enough ideas are still learned then.
    </>
  );
}

/** The ideas a test missed, each a way back to its lesson. */
export function MissedIdeas({ bookId, missed }: { bookId: string; missed: MissedIdea[] }) {
  if (missed.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="missed-ideas">
      <p className="text-sm font-medium">Ideas to look at again</p>
      <ul className="flex flex-col">
        {missed.map((m) => (
          <li key={m.lessonId}>
            <Link href={`/library/${bookId}#lesson-${m.lessonId}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 [overflow-wrap:anywhere]">
              {m.title}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const testHref = (bookId: string) => `/library/${bookId}/test`;

/** A ready book's "Final test": what is still missing, the way in, or the date it was mastered. Reading only: showing it starts nothing. */
export function BookTestCard({ bookId, test }: { bookId: string; test: BookTestForBook }) {
  if (test !== "failed" && (test.state.kind === "not_set_up" || test.state.kind === "none")) return null;
  return (
    <section aria-label="Final test" className="flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="book-test">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Trophy aria-hidden className="size-4" /> Final test
      </h2>
      {test === "failed" ? <p className="text-sm text-muted-foreground">The final test couldn&apos;t be loaded just now. Reload to try again.</p> : <Body bookId={bookId} test={test} />}
    </section>
  );
}

function Body({ bookId, test }: { bookId: string; test: Exclude<BookTestForBook, "failed"> }) {
  const { state, timeZone } = test;
  switch (state.kind) {
    case "mastered":
      return (
        <p className="text-sm" data-testid="book-mastered">
          <span className="font-medium">Mastered.</span> You passed the final test on {formatDay(state.at, timeZone)}.
        </p>
      );
    case "open":
      return (
        <>
          <p className="text-sm text-muted-foreground">A test is under way. Your answers so far are saved.</p>
          <Link href={testHref(bookId)} className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium">
            Continue the test
          </Link>
        </>
      );
    case "waiting":
      return (
        <>
          <p className="text-sm">
            Not passed yet. <TryAgain when={formatWhen(state.retryAt, timeZone)} toGo={state.toGo} />
          </p>
          <p className="text-xs text-muted-foreground">The wait is on purpose: right after seeing the answers, a pass would show little about what you remember.</p>
          <MissedIdeas bookId={bookId} missed={state.missed} />
        </>
      );
    case "too_few":
      return (
        <p className="text-sm text-muted-foreground">
          This book has {state.ideas} {state.ideas === 1 ? "idea" : "ideas"} with questions. A final test needs at least {MIN_IDEAS}.
        </p>
      );
    case "locked":
      return (
        <>
          <p className="text-sm">
            You have learned <span className="font-medium">{state.learned} of {state.ideas}</span> ideas. The test opens at {state.needed}: {state.needed - state.learned} to go.
          </p>
          <p className="text-xs text-muted-foreground">
            {LEARNED_MEANS} Reviewing is how ideas get there.
          </p>
          <Link href="/review" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
            Go to review
          </Link>
          <MissedIdeas bookId={bookId} missed={state.missed} />
        </>
      );
    case "ready":
      return (
        <>
          <p className="text-sm">{howItWorks(state.questions)}</p>
          <p className="text-xs text-muted-foreground">{COUNTS_AS_REVIEW}</p>
          <StartTestButton bookId={bookId} />
          <MissedIdeas bookId={bookId} missed={state.missed} />
        </>
      );
    default:
      return null;
  }
}
