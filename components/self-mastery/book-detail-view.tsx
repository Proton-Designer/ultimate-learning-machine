import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Castle, Mic } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { BookCoverChip } from "./book-cover-chip";
import { MemoryStrengthBar } from "./memory-strength-bar";
import { LessonCard } from "./lesson-card";
import { HiddenLessons, HideLessonButton } from "./lesson-hide";
import { DeleteLessonButton } from "./lesson-delete";
import { loadOwnExamples } from "@/lib/self-mastery/own-context/for-book";
import { loadLessonStories } from "@/lib/self-mastery/stories/for-book";
import { loadLessonAngles } from "@/lib/self-mastery/angles/for-book";
import { OpenOriginalLink } from "./open-original-link";
import { RetryBookButton } from "./retry-book-button";
import { getBookDetail } from "@/lib/self-mastery/get-book-detail";
import { getBookGoal } from "@/lib/self-mastery/goals/get-book-goal";
import { BookGoal } from "./book-goal";
import { getActivePromotionsForLessons, getTriesForLessons } from "@/lib/promotions/read";
import { looksUnclaimed, processingLabel } from "@/lib/self-mastery/ingestion-stage";
import { AutoRefreshWhileProcessing } from "./auto-refresh-while-processing";
import { AgentWorkCard } from "./agent-work-card";
import { ReadButton } from "./read-button";
import { ReadWithClaudeButton } from "./read-with-claude-button";
import { ScenarioWriter } from "./scenario-writer";
import { countLessonsWithoutScenario } from "@/lib/self-mastery/count-missing-scenarios";
import { loadBookTest } from "@/lib/self-mastery/book-test/for-book";
import { BookTestCard } from "./book-test-card";
import { loadMoreIdeas } from "@/lib/self-mastery/more-ideas/list";
import { MoreIdeasPanel } from "./more-ideas";
import { loadWaitingNotes } from "@/lib/self-mastery/learning-notes/for-book";
import { LearningNotes } from "./learning-notes";
import { BookTools } from "./book-tools";
import { RankingPanel } from "./ranking-panel";
import { loadRankingForBook } from "@/lib/self-mastery/ranking/for-book";
import { coreFirst } from "@/lib/self-mastery/ranking/rules";
import { FoundationsPanel } from "./foundations-panel";
import { loadFoundationsForBook } from "@/lib/self-mastery/foundations/for-book";
import { foundationsFirst } from "@/lib/self-mastery/foundations/rules";

export const TRYING_FAILED = "What you're trying couldn't be loaded just now, so \"Try this\" isn't offered. Reload to try again.";
export const TRIES_FAILED = "Your earlier check-in answers couldn't be loaded just now. Reload to try again.";

// No "Start studying" button on this page: the review session is entered from the library and the review page and mixes
// lessons across books. This page owns the per-book detail (lessons, mechanism / action_template, provenance, memory strength).
// `libraryHref` is where the back link goes.
export async function BookDetailView({ bookId, libraryHref, listOrder = false, foundationsOrder = false }: { bookId: string; libraryHref: string; listOrder?: boolean; foundationsOrder?: boolean }) {
  const book = await getBookDetail(bookId);
  if (!book) notFound();

  const now = new Date();
  // What the person is already trying in this book, and what happened the times before. A failed read (null) is said; it is never shown as "nothing".
  const lessonIds = book.status === "ready" ? book.lessons.map((l) => l.id) : [];
  const promotions = await getActivePromotionsForLessons(lessonIds).catch(() => null);
  const tries = await getTriesForLessons(lessonIds).catch(() => null);

  const own = book.status === "ready" && book.lessons.length > 0 ? await loadOwnExamples(book.lessons.map((l) => l.id)) : null;
  const stories = book.status === "ready" && book.lessons.length > 0 ? await loadLessonStories(book.lessons.map((l) => l.id)) : null;
  const angles = book.status === "ready" && book.lessons.length > 0 ? await loadLessonAngles(book.lessons.map((l) => l.id)) : null;
  // the person's AI ranking of this book's ideas: core first unless they ask for the list order
  const ranking = book.status === "ready" && book.lessons.length > 0 ? await loadRankingForBook(bookId, lessonIds) : null;
  const byRank = ranking?.byLesson ?? null;
  const usual = byRank && !listOrder ? coreFirst(book.lessons, (l) => byRank.get(l.id)?.tier) : book.lessons;
  // which ideas build on which, when the person's AI has looked: their order only when they ask for it
  const foundations = book.status === "ready" && book.lessons.length > 0 ? await loadFoundationsForBook(bookId, lessonIds) : null;
  const needs = foundations?.needs ?? null;
  const reordered = foundationsOrder && needs !== null && needs.size > 0;
  const lessons = reordered ? foundationsFirst(usual, (l) => l.id, needs) : usual;
  const titleOf = new Map(book.status === "ready" ? book.lessons.map((l) => [l.id, l.title]) : []);
  const finalTest = book.status === "ready" && book.lessons.length > 0 ? await loadBookTest(bookId) : null;
  const bookGoal = book.status === "ready" && book.lessons.length > 0 ? await getBookGoal(bookId).catch(() => "failed" as const) : null;
  // ideas found in the book that it did not start with
  const more = book.status === "ready" && book.lessons.length > 0 ? await loadMoreIdeas(bookId).catch(() => "failed" as const) : null;
  // what the person said they want to learn when they added the book, and isn't in a lesson yet; when this can't be read the box is simply empty
  const waitingNotes = book.status === "ready" ? await loadWaitingNotes(bookId).catch(() => "") : "";
  // lessons that have no scenario question yet; when this cannot be read the offer is simply not shown
  const withoutScenario = book.status === "ready" && book.lessons.length > 0 ? await countLessonsWithoutScenario(bookId).catch(() => 0) : 0;

  // does About you go with a scenario request? the same reading the lessons' "From your world" uses
  const ownState = book.status === "ready" && book.lessons.length > 0 ? (own?.(book.lessons[0]!.id) ?? null) : null;
  const aboutSent = ownState === "failed" ? "unknown" : ownState?.hasProfile ? "sent" : "none";

  return (
    // text lines stay at a width that can be read, on a screen of any width
    <PageContainer className="[&_p]:max-w-[70ch]">
      <Link
        href={libraryHref}
        className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 max-sm:min-h-11 text-sm text-muted-foreground transition-colors hover:text-foreground"
        data-testid="book-detail-back"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Library
      </Link>
      {/* On a phone the title takes the width beside the cover (a long one wraps, even one with no spaces) and the Read buttons get the row under it: nothing is pushed past the screen edge (15e P11). */}
      <div className="flex items-center gap-4 max-sm:flex-wrap max-sm:items-start">
        <BookCoverChip title={book.title} author={book.author} size="lg" />
        <div className="min-w-0 [overflow-wrap:anywhere] max-sm:flex-1 max-sm:basis-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground max-sm:text-xl">{book.title}</h1>
          {book.author ? <p className="text-sm text-muted-foreground">{book.author}</p> : null}
          <OpenOriginalLink url={book.sourceUrl} />
        </div>
        <div className="ml-auto flex shrink-0 flex-wrap gap-2 max-sm:ml-0 max-sm:basis-full">
          {book.canRead ? <ReadButton bookId={bookId} progressPct={book.readProgress?.pct ?? null} started={book.readProgress != null} size="default" /> : null}
          <ReadWithClaudeButton title={book.title} author={book.author} />
        </div>
      </div>

      {book.status === "failed" ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5">
          <p className="text-sm font-medium text-foreground">Couldn&apos;t process this book</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {book.errorMessage ?? "Something went wrong. Please try uploading again."}
          </p>
          <div className="mt-3">
            <RetryBookButton bookId={bookId} title={book.title} errorMessage={book.errorMessage} />
          </div>
        </div>
      ) : book.status !== "ready" && book.agentWork ? (
        <>
          {/* A connected agent is doing this book's model steps (no AI key): the real count, not a spinner. Still polls, so a finished step shows. */}
          <AutoRefreshWhileProcessing active />
          <AgentWorkCard bookId={bookId} progress={book.agentWork} />
        </>
      ) : book.status !== "ready" ? (
        (() => {
          // A third real state, distinct from "never
          // claimed" and "genuinely still working" — see looksStalled's own
          // header (lib/self-mastery/ingestion-stage.ts) and this page's
          // book prop (get-book-detail.ts), which is the only place that
          // reads ingestion_jobs.updated_at to compute it. Ordered
          // unclaimed-first: the two are mutually exclusive by
          // looksStalled's own definition (it returns false for `queued`),
          // but unclaimed is the more specific, more useful thing to say
          // when both could in principle apply.
          const unclaimed = looksUnclaimed(book.stage, new Date(book.createdAt), now);
          const stalled = !unclaimed && book.looksStalled;
          const title = unclaimed
            ? "Processing hasn't started yet"
            : stalled
              ? "This seems to have stalled"
              : processingLabel(book.stage, book.progressPct);
          const body = unclaimed
            ? "This usually means the processing service isn't running right now. No need to re-upload — it'll pick up automatically once it's back."
            : stalled
              ? "This hasn't moved in a few minutes, longer than a normal step takes. No need to re-upload — it usually catches back up on its own. If it's still stuck next time you check, try uploading it again."
              : "This can take a while — a full book is a lot to read. Feel free to leave and come back; progress is saved on our end, not in this browser tab.";
          return (
            <div className="rounded-2xl border border-border/40 bg-card p-5" data-testid="book-processing">
              <AutoRefreshWhileProcessing active />
              <p className="text-sm font-medium text-foreground">{title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{body}</p>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted/60">
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ${stalled ? "bg-[var(--accent-warning)]" : "bg-[var(--accent-info)]"}`}
                  style={{ width: `${Math.max(2, book.progressPct)}%` }}
                />
              </div>
            </div>
          );
        })()
      ) : null}

      {book.status === "ready" ? <LearningNotes key={bookId} bookId={bookId} waiting={waitingNotes} /> : null}

      {book.status === "ready" && book.lessons.length > 0 ? (
        <>
          <MemoryStrengthBar
            value={book.memoryStrength}
            label="Overall memory strength"
            reviewedCount={book.lessons.reduce((n, l) => n + l.cards.filter((c) => c.state !== "new").length, 0)}
            totalCount={book.lessons.reduce((n, l) => n + l.cards.length, 0)}
          />
          {finalTest ? <BookTestCard bookId={bookId} test={finalTest} /> : null}
          <Link href={`/library/${bookId}/recall`} className="flex min-h-11 flex-col justify-center rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="recall-link">
            <span className="text-sm font-medium text-foreground">Write what you remember</span>
            <span className="text-xs text-muted-foreground">From memory first, then compare with this book&apos;s ideas.</span>
          </Link>
          <Link href={`/library/${bookId}/podcast`} className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="podcast-link">
            <Mic className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium text-foreground">Podcast</span>
              <span className="text-xs text-muted-foreground">Two invented hosts talk through this book&apos;s lessons, for walking or driving.</span>
            </span>
          </Link>
          <Link href={`/library/palaces/new?book=${bookId}`} className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="palace-link">
            <Castle className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium text-foreground">Build a memory palace</span>
              <span className="text-xs text-muted-foreground">Put this book&apos;s core ideas on a route you know, one per place.</span>
            </span>
          </Link>
          {bookGoal ? <BookGoal bookId={bookId} goal={bookGoal === "failed" ? "failed" : bookGoal.goal} known={bookGoal === "failed" ? [] : bookGoal.known} /> : null}
          <BookTools
            about={`Scenario questions, core ideas, foundations.${reordered ? " The lessons are shown foundations first." : byRank && byRank.size > 0 && !listOrder ? " The lessons are shown core ideas first." : ""}`}
            startOpen={listOrder || foundationsOrder || ranking?.view.status === "failed" || foundations?.view.status === "failed"}
          >
            <ScenarioWriter bookId={bookId} missing={withoutScenario} about={aboutSent} />
            {ranking ? <RankingPanel bookId={bookId} view={ranking.view} listOrder={listOrder} reordered={reordered} /> : null}
            {foundations ? <FoundationsPanel bookId={bookId} view={foundations.view} foundationsOrder={reordered} /> : null}
          </BookTools>
          {promotions === null ? (
            <p className="text-sm text-muted-foreground" role="status" data-testid="trying-failed">
              {TRYING_FAILED}
            </p>
          ) : null}
          {tries === null ? (
            <p className="text-sm text-muted-foreground" role="status" data-testid="tries-failed">
              {TRIES_FAILED}
            </p>
          ) : null}
          <div className="flex flex-col gap-4">
            {lessons.map((lesson, place) => (
              <div key={lesson.id} id={`lesson-${lesson.id}`} className="scroll-mt-20">
                <LessonCard lesson={lesson} foldable startOpen={place === 0} readerHref={book.canRead ? `/read/${bookId}` : null} promotion={promotions === null ? "unknown" : (promotions[lesson.id] ?? null)} tries={tries?.[lesson.id] ?? []} own={own?.(lesson.id) ?? null} story={stories?.(lesson.id) ?? null} angles={angles?.(lesson.id) ?? null} ranking={byRank ? (byRank.get(lesson.id) ?? "unranked") : null} buildsOn={needs?.get(lesson.id)?.map((id) => ({ id, title: titleOf.get(id) ?? "" })) ?? null} manageCards />
                <div className="mt-1 flex justify-end gap-1">
                  <HideLessonButton lessonId={lesson.id} title={lesson.title} />
                  <DeleteLessonButton lessonId={lesson.id} title={lesson.title} cardCount={lesson.cards.length} />
                </div>
              </div>
            ))}
          </div>
          <HiddenLessons lessons={book.hiddenLessons ?? []} />
          {more ? <MoreIdeasPanel more={more} /> : null}
        </>
      ) : null}

      {book.status === "ready" && book.lessons.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {(book.hiddenLessons ?? []).length > 0 ? "Every lesson of this book is hidden." : book.ingestionMode === "reader" ? "This book is for reading: it has no lesson cards." : "No lessons found for this book yet."}
        </p>
      ) : null}
      {book.status === "ready" && book.lessons.length === 0 && (book.hiddenLessons ?? []).length > 0 ? <HiddenLessons lessons={book.hiddenLessons ?? []} /> : null}
    </PageContainer>
  );
}
