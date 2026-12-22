"use client";

import { useEffect, useRef, useState } from "react";
import { Lightbulb, Sparkles, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProvenanceQuote } from "./provenance-quote";
import { ProvenanceDrillDown } from "./provenance-drill-down";
import { MemoryStrengthBar } from "./memory-strength-bar";
import { PromoteLessonSheet } from "@/components/promotions/promote-lesson-sheet";
import { LessonTries } from "@/components/promotions/lesson-tries";
import { OwnExample } from "./own-example";
import { LessonStory } from "./lesson-story";
import { LessonAngles, type LessonAnglesState } from "./lesson-angles";
import { LessonPractice } from "./lesson-practice";
import { ScenarioMine } from "./scenario-mine";
import { ManageCards } from "./lesson-delete";
import { countWords, readingTime } from "@/lib/self-mastery/reading-time";
import type { Story } from "@/lib/self-mastery/stories/store";
import { TIER_WORDS } from "@/lib/self-mastery/ranking/rules";
import type { IdeaRank } from "@/lib/self-mastery/ranking/store";
import type { LessonTry, PromotionOfLesson } from "@/lib/promotions/types";
import type { BookDetailLesson, EvidenceStrength } from "@/lib/self-mastery/types";
import { quoteFromNotes } from "@/lib/self-mastery/learning-notes/lines";
import { AI_EXAMPLE_NOTE } from "@/lib/self-mastery/example-note";

// DB enum values, not packages/design's stale "strong_research_base"
// spelling — the ULM lead's explicit instruction not to inherit that drift.
const EVIDENCE_LABEL: Record<EvidenceStrength, string> = {
  author_anecdote: "Author anecdote",
  single_study: "Single study",
  strong_research: "Strong research base",
};

const CARD_STATE_LABEL: Record<string, string> = {
  new: "Not yet reviewed",
  learning: "Learning",
  review: "Reviewing",
  relearning: "Relearning",
};

/** The lesson's "From your world": null = not offered; "failed" = couldn't be read just now (the lesson still reads without it). */
export type OwnExampleState = { example: string | null; hasProfile: boolean } | "failed" | null;

/** The lesson's "Story": null = not offered; "failed" = couldn't be read just now. */
export type LessonStoryState = { story: Story | null } | "failed" | null;

// readerHref: the reader page of this book, or null when it cannot be read there (the source-passage dialog then offers no link).
// The order is the reading order: why it works, the idea, the book's own words (a quote, not an invented example), the AI's example (said to be the AI's), an example from the person's world, how to use it.
export { AI_EXAMPLE_NOTE };

/** `promotion` "unknown": what is being tried could not be read, so nothing is offered (the page says why). */
export function LessonCard({ lesson, foldable = false, startOpen = true, readerHref = null, promotion = null, tries = [], own = null, story = null, angles = null, ranking = null, buildsOn = null, manageCards = false }: { lesson: BookDetailLesson; /** On the book page: shown short (title, idea, review strength) until opened. */ foldable?: boolean; startOpen?: boolean; readerHref?: string | null; promotion?: PromotionOfLesson | "unknown" | null; tries?: LessonTry[]; own?: OwnExampleState; story?: LessonStoryState; angles?: LessonAnglesState; ranking?: IdeaRank | "unranked" | null; buildsOn?: { id: string; title: string }[] | null; /** On the book page: "Manage cards", each card with Delete. */ manageCards?: boolean }) {
  const [drillDownOpen, setDrillDownOpen] = useState(false);
  const [mine, setMine] = useState(own && own !== "failed" ? own.example : null);
  // the lesson's own words as shown: not the labels, not the story (closed until opened)
  const words = countWords([lesson.title, lesson.mechanism, lesson.coreClaim, lesson.provenanceQuote, lesson.aiExample ?? null, mine, lesson.actionTemplate]);
  const reviewedCount = lesson.cards.filter((c) => c.state !== "new").length;
  const [open, setOpen] = useState(!foldable || startOpen);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!foldable) return;
    const mine = `#lesson-${lesson.id}`;
    const show = () => {
      if (window.location.hash !== mine) return;
      setOpen(true);
      requestAnimationFrame(() => card.current?.scrollIntoView?.());
    };
    // a link to this lesson from the same page moves the address without saying so, so the press is heard too
    const pressed = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(`a[href$="${mine}"]`)) setOpen(true);
    };
    show();
    window.addEventListener("hashchange", show);
    document.addEventListener("click", pressed, true);
    return () => {
      window.removeEventListener("hashchange", show);
      document.removeEventListener("click", pressed, true);
    };
  }, [foldable, lesson.id]);
  // made from the person's own notes: their words are never shown as the book's, and there is no passage to open
  const myNote = quoteFromNotes(lesson.provenanceQuote);
  const strength =
    lesson.cards.length > 0 ? <MemoryStrengthBar value={lesson.memoryStrength} label="This lesson" size="sm" reviewedCount={reviewedCount} totalCount={lesson.cards.length} /> : null;
  const toggle = foldable ? (
    <Button type="button" variant="outline" size="sm" className="min-h-11 self-start" aria-expanded={open} aria-label={`${open ? "Close" : "Open"} the lesson: ${lesson.title}`} onClick={() => setOpen(!open)}>
      {open ? "Close" : "Open lesson"}
    </Button>
  ) : null;

  if (!open) {
    return (
      <div className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-5 [overflow-wrap:anywhere]" data-testid="lesson-short">
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold text-foreground">{lesson.title}</h3>
          {lesson.coreClaim ? <p className="text-sm text-foreground">{lesson.coreClaim}</p> : null}
        </div>
        {strength}
        {toggle}
      </div>
    );
  }

  return (
    <div ref={card} className="flex flex-col gap-4 rounded-2xl border border-border/40 bg-card p-5 [overflow-wrap:anywhere]">
      {toggle}
      <div className="flex flex-col gap-0.5">
        <h3 className="text-base font-semibold text-foreground">{lesson.title}</h3>
        <p className="text-xs text-muted-foreground" data-testid="lesson-time">
          {readingTime(words)}
        </p>
        {ranking === "unranked" ? (
          <p className="text-xs text-muted-foreground" data-testid="lesson-ranking">
            Added after the ranking: not ranked.
          </p>
        ) : ranking ? (
          <p className="text-xs text-muted-foreground" data-testid="lesson-ranking">
            <span className="font-medium text-foreground">{TIER_WORDS[ranking.tier]}</span> (your AI): {ranking.reason}
          </p>
        ) : null}
        {buildsOn && buildsOn.length > 0 ? (
          <div className="flex flex-col text-xs text-muted-foreground" data-testid="lesson-builds-on">
            <span>Builds on (your AI):</span>
            {buildsOn.map((b) => (
              <a key={b.id} href={`#lesson-${b.id}`} className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4">
                {b.title}
              </a>
            ))}
          </div>
        ) : null}
      </div>

      {lesson.mechanism ? (
        <div className="flex gap-2.5">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium text-muted-foreground">Why it works</p>
            <p className="text-sm text-foreground">{lesson.mechanism}</p>
          </div>
        </div>
      ) : null}

      {lesson.coreClaim ? (
        <div className="flex gap-2.5">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium text-muted-foreground">The idea</p>
            <p className="text-sm text-foreground">{lesson.coreClaim}</p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-medium text-muted-foreground">{myNote === null ? <>In the book&apos;s words</> : "From your notes"}</p>
        {myNote === null ? (
          <button type="button" onClick={() => setDrillDownOpen(true)} className="text-left transition-opacity hover:opacity-90">
            <ProvenanceQuote quote={lesson.provenanceQuote} pageRef={lesson.pageRef} sectionTitle={lesson.sectionTitle} timePlace={lesson.timePlace} />
          </button>
        ) : (
          <ProvenanceQuote quote={myNote} />
        )}
      </div>

      {lesson.aiExample ? (
        <div className="flex min-w-0 flex-col gap-0.5" data-testid="lesson-example">
          <p className="text-xs font-medium text-muted-foreground">Example</p>
          <p className="text-sm text-foreground">{lesson.aiExample}</p>
          <p className="text-xs text-muted-foreground">{AI_EXAMPLE_NOTE}</p>
        </div>
      ) : null}

      {own === "failed" ? (
        <p className="text-sm text-muted-foreground">Examples from your world couldn&apos;t be loaded just now. Reload to try again.</p>
      ) : own ? (
        <OwnExample lessonId={lesson.id} lessonTitle={lesson.title} initial={own.example} hasProfile={own.hasProfile} onShown={setMine} />
      ) : null}

      {lesson.actionTemplate ? (
        <div className="flex gap-2.5">
          <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium text-muted-foreground">How to use it</p>
            <p className="text-sm text-foreground">{lesson.actionTemplate}</p>
          </div>
        </div>
      ) : null}

      {story === "failed" ? (
        <p className="text-sm text-muted-foreground">This lesson&apos;s story couldn&apos;t be loaded just now. Reload to try again.</p>
      ) : story ? (
        <LessonStory lessonId={lesson.id} lessonTitle={lesson.title} initial={story.story} />
      ) : null}

      {angles ? <LessonAngles lessonId={lesson.id} lessonTitle={lesson.title} state={angles} /> : null}
      {own && own !== "failed" && own.hasProfile && lesson.cards.some((c) => c.promptType === "application" && c.state === "new" && !c.paused) ? <ScenarioMine lessonId={lesson.id} lessonTitle={lesson.title} /> : null}
      <LessonPractice lessonId={lesson.id} lessonTitle={lesson.title} />

      {promotion === "unknown" ? null : <PromoteLessonSheet lessonId={lesson.id} lessonTitle={lesson.title} actionTemplate={lesson.actionTemplate} existingPromotion={promotion} />}
      <LessonTries tries={tries} />

      <div className="flex items-center justify-between gap-3">
        {lesson.evidenceStrength ? (
          <span className="text-xs text-muted-foreground">{EVIDENCE_LABEL[lesson.evidenceStrength]}</span>
        ) : (
          <span />
        )}
        {myNote === null ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setDrillDownOpen(true)}>
            See in context
          </Button>
        ) : null}
      </div>

      {lesson.cards.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {strength}
          {/* Per-card breakdown alongside the aggregate, not instead of it
              (ULM lead: "strictly more informative" to show both). */}
          <ul className="flex flex-wrap gap-1.5">
            {lesson.cards.map((c) => (
              <li
                key={c.cardId}
                className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground"
                title={c.promptType}
              >
                {CARD_STATE_LABEL[c.state] ?? c.state}
              </li>
            ))}
          </ul>
          {manageCards ? <ManageCards cards={lesson.cards} /> : null}
        </div>
      ) : null}

      <ProvenanceDrillDown
        open={drillDownOpen}
        onOpenChange={setDrillDownOpen}
        quote={lesson.provenanceQuote}
        pageRef={lesson.pageRef}
        sectionTitle={lesson.sectionTitle}
        timePlace={lesson.timePlace}
        sourceChunkId={lesson.sourceChunkId}
        readerHref={readerHref}
      />
    </div>
  );
}
