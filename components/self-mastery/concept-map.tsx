import Link from "next/link";
import { ArrowLeft, ChevronDown, Network } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { ConceptMatching, SplitButton } from "./concept-matching";
import { ConceptCompare, FAILED_WORDS as COMPARE_FAILED_WORDS, NOT_SET_UP_WORDS as COMPARE_NOT_SET_UP_WORDS } from "./concept-compare";
import type { MapComparisons } from "@/lib/self-mastery/compare/for-map";
import { PairClash } from "./pair-clash";
import type { MapPairs } from "@/lib/self-mastery/pairs/for-map";
import { ConceptStep, FAILED_WORDS, SkillSummary, StepMark, type SkillState } from "./skill-tree";
import { conceptProgress } from "@/lib/self-mastery/skill/concept-steps";
import { STEPS, type LessonProgress, type StepKey } from "@/lib/self-mastery/skill/steps";
import type { Concept, ConceptSource } from "@/lib/self-mastery/concepts/build-concepts";
import type { ConceptMap } from "@/lib/self-mastery/concepts/fetch-concepts";

/** Plain words about how far the grouping can be trusted, from what the map was built with. Null when there is nothing to group. */
export function groupingNote(map: Pick<ConceptMap, "bookCount" | "lessonCount" | "withVector">): string | null {
  if (map.lessonCount === 0) return null;
  if (map.bookCount < 2) return "With only one book there is nothing to merge yet. When another book shares an idea, it appears here once.";
  if (map.withVector === 0) return "Books are grouped only when they word an idea alike, so the same idea in different words can still appear twice.";
  return "Books are grouped when they word an idea alike or very nearly mean the same, so some repeats can remain.";
}

const lessonHref = (s: ConceptSource) => `/library/${s.bookId}#lesson-${s.lessonId}`;

function Source({ source, name, named }: { source: ConceptSource; name: string; /** The book's title is already said just above. */ named: boolean }) {
  return (
    <li className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-3">
      {named ? null : <p className="break-words text-xs font-medium text-muted-foreground">{source.bookTitle}</p>}
      <Link href={lessonHref(source)} className="inline-flex min-h-11 min-w-0 items-center text-sm font-medium text-foreground underline underline-offset-4 [overflow-wrap:anywhere]">
        {source.title}
        <span className="sr-only">{`, lesson in ${source.bookTitle}`}</span>
      </Link>
      {/* each book's own sentence stays visible, so grouping never hides what one of them says */}
      {source.claim && source.title !== name ? <p className="break-words text-sm text-muted-foreground">{source.claim}</p> : null}
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground">
          Quote{source.page ? `, page ${source.page}` : source.time ? `, at ${source.time}` : ""}
          <span className="sr-only">{` from ${source.bookTitle}`}</span>
        </summary>
        <blockquote className="break-words pb-1 italic text-foreground">“{source.quote}”</blockquote>
      </details>
    </li>
  );
}

/** One idea, short: its name, one line and the step reached. Everything else opens on a press, so a long map can be walked. */
function Entry({ concept, byLesson, comparisons }: { concept: Concept; byLesson: ReadonlyMap<string, LessonProgress> | null; comparisons: MapComparisons | null }) {
  const progress = byLesson ? conceptProgress(concept, byLesson) : null;
  // a one-book idea's "why" line names the book: its source doesn't name it again
  const named = concept.sources.length === 1 && concept.why.includes(concept.sources[0]!.bookTitle);
  return (
    <li className="group flex min-w-0 flex-col gap-1 rounded-2xl border border-border/60 bg-card p-4 sm:p-5" data-testid="concept">
      <h3 className="break-words text-base font-semibold text-foreground">{concept.name}</h3>
      {concept.sentence ? <p className="line-clamp-1 break-words text-sm text-foreground group-has-[>details[open]]:line-clamp-none">{concept.sentence}</p> : null}
      {concept.joinedBy === "ai" ? (
        <p className="break-words text-xs font-medium text-primary" data-testid="concept-ai-match">
          AI match: your AI said these are the same idea. It can be wrong.
        </p>
      ) : null}
      {/* opened, the whole step with what comes next is below: it isn't shown twice */}
      {progress ? (
        <p className="flex flex-wrap items-center gap-2 text-xs font-medium group-has-[>details[open]]:hidden" data-testid="concept-step-short">
          <StepMark step={progress.step} />
          {STEPS[progress.step].word}
        </p>
      ) : null}
      <details className="min-w-0">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden className="size-4 shrink-0 -rotate-90 group-has-[>details[open]]:rotate-0" />
          {concept.bookCount > 1 ? `From ${concept.bookCount} books: why here, sources and quotes` : "Why here, source and quote"}
          <span className="sr-only">{`, ${concept.name}`}</span>
        </summary>
        <div className="flex min-w-0 flex-col gap-3 pt-1">
          <p className="break-words text-xs text-muted-foreground" data-testid="concept-why">
            {concept.why}
            {concept.joinedBy === "words" ? " Grouped because the wording is close." : concept.joinedBy === "meaning" ? " Grouped because the meaning is close." : ""}
          </p>
          {byLesson ? <ConceptStep concept={concept} byLesson={byLesson} /> : null}
          <ul className="flex min-w-0 flex-col gap-3" aria-label={`Where “${concept.name}” comes from`}>
            {concept.sources.map((s) => (
              <Source key={s.lessonId} source={s} name={concept.name} named={named} />
            ))}
          </ul>
          {concept.bookCount > 1 && comparisons?.status === "ok" ? (
            <ConceptCompare name={concept.name} lessonIds={concept.sources.map((s) => s.lessonId)} books={concept.bookCount} saved={comparisons.byConcept.get(concept.id) ?? null} hasKey={comparisons.hasKey} />
          ) : null}
          {concept.joinedBy === "ai" ? <SplitButton lessonIds={concept.sources.map((s) => s.lessonId)} name={concept.name} /> : null}
        </div>
      </details>
    </li>
  );
}

function Group({ title, concepts, byLesson, comparisons }: { title: string; concepts: Concept[]; byLesson: ReadonlyMap<string, LessonProgress> | null; comparisons: MapComparisons | null }) {
  if (concepts.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h2 className="text-lg font-semibold">
        {title} <span className="text-sm font-normal text-muted-foreground">({concepts.length})</span>
      </h2>
      <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {concepts.map((c) => (
          <Entry key={c.id} concept={c} byLesson={byLesson} comparisons={comparisons} />
        ))}
      </ul>
    </section>
  );
}

export function ConceptMapView({ map, skill = null, filter = null, comparisons = null, pairs = null }: { map: ConceptMap; skill?: SkillState | null; filter?: StepKey | null; comparisons?: MapComparisons | null; pairs?: MapPairs | null }) {
  const byLesson = skill?.status === "ok" ? skill.byLesson : null;
  // without progress there is nothing to filter by: everything is shown
  const shown = byLesson && filter ? map.concepts.filter((c) => STEPS[conceptProgress(c, byLesson)?.step ?? 0].key === filter) : map.concepts;
  const note = groupingNote(map);
  const merged = map.concepts.filter((c) => c.bookCount > 1).length;
  return (
    <PageContainer>
      <Link href="/library" className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Library
      </Link>
      <PageHeader
        title="Concept map"
        description={
          map.lessonCount === 0
            ? "Every idea from your books in one list."
            : `${map.concepts.length} ${map.concepts.length === 1 ? "idea" : "ideas"} from ${map.bookCount} ${map.bookCount === 1 ? "book" : "books"}${merged > 0 ? `, ${merged} shared between books` : ""}.`
        }
      />
      {note ? (
        <p className="text-sm text-muted-foreground" data-testid="concept-note">
          {note}
        </p>
      ) : null}
      {map.bookCount > 1 ? (
        <Link href="/library/concepts/two-authors" className="inline-flex min-h-11 w-fit items-center text-sm font-medium underline underline-offset-4" data-testid="two-authors-link">
          How would two authors handle a problem of yours?
        </Link>
      ) : null}
      {map.bookCount > 1 && map.matchingAvailable ? <ConceptMatching /> : null}
      {pairs ? <PairClash view={pairs} /> : null}
      {map.rankingsFailed ? (
        <p role="status" className="text-sm text-muted-foreground" data-testid="concept-rankings-failed">
          Your AI rankings couldn&apos;t be loaded just now: ideas are placed by the lesson lists.
        </p>
      ) : null}
      {merged > 0 && (comparisons?.status === "failed" || comparisons?.status === "not_set_up") ? (
        <p role="status" className="text-sm text-muted-foreground" data-testid="concept-compare-off">
          {comparisons.status === "failed" ? COMPARE_FAILED_WORDS : COMPARE_NOT_SET_UP_WORDS}
        </p>
      ) : null}
      {map.truncated ? (
        <p role="status" className="text-sm text-muted-foreground">
          Your library is very large: this map shows the first {map.lessonCount} lessons.
        </p>
      ) : null}
      {map.lessonCount === 0 ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center" data-testid="concepts-empty">
          <Network className="size-8 text-muted-foreground/50" strokeWidth={1.5} aria-hidden />
          <p className="text-base font-medium">No ideas yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">When a book has finished processing, its lessons appear here.</p>
          <Link href="/library" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
            Go to your library
          </Link>
        </div>
      ) : (
        <>
          {skill?.status === "failed" ? (
            <p role="status" className="text-sm" data-testid="skill-failed">
              {FAILED_WORDS}
            </p>
          ) : null}
          {byLesson ? <SkillSummary concepts={map.concepts} byLesson={byLesson} filter={filter} /> : null}
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="skill-none">
              No ideas are at this step right now.
            </p>
          ) : null}
          <Group title="Core ideas" concepts={shown.filter((c) => c.core)} byLesson={byLesson} comparisons={comparisons} />
          <Group title="Also worth knowing" concepts={shown.filter((c) => !c.core)} byLesson={byLesson} comparisons={comparisons} />
        </>
      )}
    </PageContainer>
  );
}
