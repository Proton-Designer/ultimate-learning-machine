import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { PromoteLessonSheet } from "@/components/promotions/promote-lesson-sheet";
import type { PromotionOfLesson } from "@/lib/promotions/types";
import { SOLID_DAYS, type StageProgress, type TrainingPage } from "@/lib/self-mastery/training/shape";
import { AddTrainingFile } from "./add-training-file";
import { ExplainOutLoud } from "./explain-out-loud";
import { TrainingButton } from "./training-button";

/** At most this many of today's practices are offered for "Use one this week": a choice, not a list to work through. */
export const OFFERED = 3;
export const TRAINING_FAILED = "Your training couldn't be loaded just now. Reload to try again.";
export const CARDS_FIRST = "Answer some cards first. This step uses a practice from today.";

function Frame({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <PageContainer className="max-w-2xl [overflow-wrap:anywhere]">
      <Link href="/review" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Back to review
      </Link>
      <PageHeader title={title} description={description} />
      {children}
    </PageContainer>
  );
}

function Step({ number, title, minutes, children }: { number: number; title: string; minutes: number; children: React.ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col items-start gap-3 rounded-2xl border border-border/60 bg-card p-4">
      <h2 className="flex w-full items-baseline justify-between gap-3 text-base font-semibold">
        <span>
          {number}. {title}
        </span>
        <span className="shrink-0 text-xs font-normal text-muted-foreground">about {minutes} min</span>
      </h2>
      {children}
    </li>
  );
}

function Stage({ stage }: { stage: StageProgress }) {
  const share = (n: number) => `${(n / stage.practices) * 100}%`;
  return (
    <li className="flex flex-col gap-1.5" data-testid="training-stage">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0">{stage.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {stage.solid} solid, {stage.begun - stage.solid} learning, {stage.practices - stage.begun} new
        </span>
      </div>
      <div aria-hidden className="relative h-2 overflow-hidden rounded-full bg-muted">
        <div className="absolute inset-y-0 left-0 bg-primary/35" style={{ width: share(stage.begun) }} />
        <div className="absolute inset-y-0 left-0 bg-primary" style={{ width: share(stage.solid) }} />
      </div>
    </li>
  );
}

export function TrainingFailed() {
  return (
    <Frame title="Training" description="Your own practices, learned by heart.">
      <p className="text-sm" role="alert">
        {TRAINING_FAILED}
      </p>
    </Frame>
  );
}

export function TrainingView({ track, trying }: { track: TrainingPage | null; trying: Record<string, PromotionOfLesson> | null }) {
  if (!track) {
    return (
      <Frame title="Training" description="Your own practices, learned by heart, apart from your books.">
        <p className="text-sm text-muted-foreground" data-testid="training-none">
          You have no training yet. Add a training file to start. Only you can see it.
        </p>
        <AddTrainingFile first />
      </Frame>
    );
  }
  const total = track.stages.reduce((n, s) => n + s.practices, 0);
  const solid = track.stages.reduce((n, s) => n + s.solid, 0);
  return (
    <Frame title={`${track.title} training`} description="About 30 minutes a day: answer, explain, use. Only you can see this.">
      <ol className="flex min-w-0 flex-col gap-3" aria-label="Today's training">
        <Step number={1} title="Answer from memory" minutes={15}>
          <TrainingButton ready={track.ready} answeredToday={track.answeredToday} />
        </Step>
        <Step number={2} title="Explain one out loud" minutes={10}>
          {track.today[0] ? <ExplainOutLoud key={track.today[0].cardId} practices={track.today} /> : <p className="text-sm text-muted-foreground">{CARDS_FIRST}</p>}
        </Step>
        <Step number={3} title="Use one this week" minutes={5}>
          {track.today.length === 0 ? (
            <p className="text-sm text-muted-foreground">{CARDS_FIRST}</p>
          ) : trying === null ? (
            <p className="text-sm text-muted-foreground">Your plans couldn&apos;t be loaded just now. Reload to try again.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Pick one and say when you will do it. ULM asks how it went in a few days.</p>
              <ul className="flex w-full min-w-0 flex-col gap-3">
                {track.today.slice(0, OFFERED).map((p) => (
                  <li key={p.lessonId} className="flex min-w-0 flex-col items-start gap-1.5" data-testid="training-use">
                    <p className="text-sm font-medium">{p.title}</p>
                    <PromoteLessonSheet lessonId={p.lessonId} lessonTitle={p.title} actionTemplate={p.use ?? p.title} existingPromotion={trying[p.lessonId] ?? null} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </Step>
      </ol>
      <section className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4" aria-labelledby="training-progress">
        <h2 id="training-progress" className="text-base font-semibold">
          {solid} of {total} solid
        </h2>
        <p className="text-xs text-muted-foreground">Solid means you are expected to still know it {SOLID_DAYS} days after your last answer.</p>
        <ul className="flex flex-col gap-3">
          {track.stages.map((s) => (
            <Stage key={s.name} stage={s} />
          ))}
        </ul>
        <Link href={`/library/${track.bookId}`} className="inline-flex min-h-11 w-fit items-center text-sm underline underline-offset-4">
          Read every practice
        </Link>
      </section>
      <AddTrainingFile />
    </Frame>
  );
}
