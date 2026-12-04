import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import type { Podcast } from "@/lib/self-mastery/podcast/store";
import { LESSONS_PER_PART, WHOLE_BOOK } from "@/lib/self-mastery/podcast/topics";
import { USUAL_LENGTH } from "@/lib/self-mastery/podcast/script";
import { ONE_PRESS, PodcastMake } from "./podcast-make";
import { PodcastPlayer, type PlayerPart } from "./podcast-player";

export const FAILED_WORDS = "This book's podcast couldn't be loaded just now. Reload to try again.";

function Frame({ bookId, children }: { bookId: string; children: React.ReactNode }) {
  return (
    <PageContainer className="max-w-2xl [overflow-wrap:anywhere]">
      <Link href={`/library/${bookId}`} className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Back to the book
      </Link>
      <PageHeader title="Podcast" description="Two invented hosts talk through your lessons, read aloud by your browser's own voices. Made by your AI; it can be wrong." />
      {children}
    </PageContainer>
  );
}

export function PodcastFailed({ bookId }: { bookId: string }) {
  return (
    <Frame bookId={bookId}>
      <p className="text-sm" role="alert">
        {FAILED_WORDS}
      </p>
    </Frame>
  );
}

/** A book's podcast: the player for the parts made so far, then, per chapter (or for the whole book), what the next press would make. */
export function PodcastView({ podcast }: { podcast: Podcast }) {
  const { bookId, topics } = podcast;
  const whole = topics.length === 1 && topics[0]!.key === WHOLE_BOOK;
  const parts: PlayerPart[] = topics.flatMap((t) => t.parts.map((p, i) => ({ lessonId: p.lessonId, title: p.title, lines: p.lines, topic: t.title, number: i + 1 })));
  return (
    <Frame bookId={bookId}>
      <p className="text-sm font-medium">{podcast.bookTitle}</p>
      {!podcast.available ? (
        <p className="text-sm text-muted-foreground">Podcasts aren&apos;t set up on this server yet.</p>
      ) : topics.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="podcast-no-lessons">
          This book has no lessons to talk about yet.
        </p>
      ) : (
        <>
          {parts.length > 0 ? (
            // a changed list is a new reading: the player starts afresh (a page refresh with the same parts leaves it playing)
            <PodcastPlayer key={JSON.stringify(parts.map((p) => [p.lessonId, p.title, p.lines]))} parts={parts} />
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="podcast-none">
              No parts yet. Nothing is made until you press a button below.
            </p>
          )}
          <section aria-label="Make parts" className="flex min-w-0 flex-col gap-3">
            <h2 className="text-lg font-semibold">Make parts</h2>
            <p className="text-sm text-muted-foreground">
              {whole ? "This book's saved lessons name no chapters, so the parts follow the book from the start." : "Parts follow the book's chapters."} One part talks through up to {LESSONS_PER_PART} lessons and {USUAL_LENGTH}.
            </p>
            {topics.some((t) => t.next.length > 0) ? <p className="text-sm text-muted-foreground">{ONE_PRESS}</p> : null}
            <ul className="flex min-w-0 flex-col gap-3">
              {topics.map((t) => (
                <li key={t.key} className="flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/60 bg-card p-4" data-testid="podcast-topic">
                  <h3 className="text-base font-semibold">{t.title}</h3>
                  <p className="text-xs text-muted-foreground">
                    {t.lessons.length} {t.lessons.length === 1 ? "lesson" : "lessons"} · {t.parts.length} {t.parts.length === 1 ? "part" : "parts"} made
                  </p>
                  {t.next.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Every lesson here is in a part.</p>
                  ) : (
                    <PodcastMake bookId={bookId} topicKey={t.key} topicTitle={t.title} number={t.parts.length + 1} lessons={t.next.map((l) => ({ id: l.id, title: l.title }))} partsLeft={t.partsLeft} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Frame>
  );
}
