import Link from "next/link";
import { cn } from "@/lib/utils";
import type { Concept } from "@/lib/self-mastery/concepts/build-concepts";
import { conceptProgress, stepCounts } from "@/lib/self-mastery/skill/concept-steps";
import { STEPS, nextStep, type LessonProgress, type Step, type StepKey } from "@/lib/self-mastery/skill/steps";

/** The progress shown on the concept map, or that it could not be read (never shown as "nothing yet"). */
export type SkillState = { status: "ok"; byLesson: ReadonlyMap<string, LessonProgress> } | { status: "failed" };

/** Four small blocks, as many filled as the step: shape as well as color, always beside the word. */
export function StepMark({ step }: { step: Step }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center gap-0.5" data-testid="step-mark" data-step={step}>
      {[1, 2, 3, 4].map((n) => (
        <span key={n} className={cn("size-2.5 rounded-[3px] border", n <= step ? "border-primary bg-primary" : "border-muted-foreground/60")} />
      ))}
    </span>
  );
}

export const FAILED_WORDS = "Your progress couldn't be loaded just now. The map itself is complete. Reload to try again.";

/** The counts per step, each a link that shows only those ideas, and how a step is earned. */
export function SkillSummary({ concepts, byLesson, filter }: { concepts: readonly Concept[]; byLesson: ReadonlyMap<string, LessonProgress>; filter: StepKey | null }) {
  const counts = stepCounts(concepts, byLesson);
  const chip = "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm aria-[current=true]:border-foreground aria-[current=true]:font-semibold";
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="skill-summary">
      <nav aria-label="Show ideas by step">
        <ul className="flex flex-wrap gap-2">
          <li>
            <Link href="/library/concepts" aria-current={filter === null ? "true" : undefined} className={chip}>
              All ({concepts.length})
            </Link>
          </li>
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <Link href={`/library/concepts?step=${s.key}`} aria-current={filter === s.key ? "true" : undefined} className={chip}>
                <StepMark step={i as Step} />
                {s.word} ({counts[i]})
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-3 text-muted-foreground">How an idea lights up, and why it can go dim</summary>
        <ul className="flex flex-col gap-1 pb-2 text-muted-foreground">
          <li>Seen: you answered one of its questions.</li>
          <li>Understood: its why question was last answered Good or Easy.</li>
          <li>Recalled: its recall question went well again on a later day, and you are still likely to remember it (70% or more).</li>
          <li>Applied: at a check-in on “Try this” you answered “I do this now”.</li>
          <li>Reading or scrolling never counts. A step can go down: Again or Hard takes it back, and a recall that has faded shows as Understood. Applied stays.</li>
        </ul>
      </details>
    </div>
  );
}

/** On an idea: its step, which book's lesson it comes from, and what moves it up next. */
export function ConceptStep({ concept, byLesson }: { concept: Concept; byLesson: ReadonlyMap<string, LessonProgress> }) {
  const p = conceptProgress(concept, byLesson);
  if (!p) return null;
  const next = nextStep(p.lesson);
  const word = STEPS[p.step].word;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-testid="concept-step">
      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <StepMark step={p.step} />
        {word}
        {p.lesson.note === "faded" ? <span className="font-normal text-muted-foreground">(faded)</span> : null}
      </p>
      {concept.sources.length > 1 ? <p className="max-w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">From your furthest lesson: “{p.source.title}” in {p.source.bookTitle}.</p> : null}
      <p className="break-words text-sm text-muted-foreground">{p.step === 4 ? next.text : `Next: ${next.text}`}</p>
      {next.to === "review" ? (
        <Link href="/review" aria-label={`Go to review for ${concept.name}`} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
          Go to review
        </Link>
      ) : next.to === "lesson" ? (
        <Link href={`/library/${p.source.bookId}#lesson-${p.source.lessonId}`} aria-label={`Open the lesson for ${concept.name}`} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
          Open the lesson
        </Link>
      ) : null}
    </div>
  );
}
