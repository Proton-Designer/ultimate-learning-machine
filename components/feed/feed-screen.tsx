"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronLeft, ChevronUp, RotateCcw, Trash2, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { runSave } from "@/lib/client/run-save";
import { countWords, readingTime } from "@/lib/self-mastery/reading-time";
import { SignInLink } from "@/components/ui/save-problem";
import { sendQuietly } from "@/lib/client/send-quietly";
import { ProvenanceQuote } from "@/components/self-mastery/provenance-quote";
import { AI_EXAMPLE_NOTE } from "@/lib/self-mastery/example-note";
import { useAutoAdvance } from "./use-auto-advance";
import { SpeakAnswer } from "@/components/shared/speak-answer";
import { ANSWER_BOX_MAX, boxFullWords } from "@/lib/client/speech";
import { revealCardAnswer, gradeCard } from "@/app/(app)/personal/self-mastery-session-actions";
import { feedChoices, startFeedSession } from "@/app/(app)/feed/actions";
import { hideLesson, unhideLesson } from "@/app/(app)/library/hide-lesson-actions";
import { sameAnswer } from "@/lib/self-mastery/feed/choices";
import type { FeedItem, FeedLesson, FeedQuiz } from "@/lib/self-mastery/feed/build-feed";
import { holds, lessonSlide, sentencesOf, type SlideSentence } from "@/lib/self-mastery/feed/slide";
import { ConfidenceStep, SAY_FIRST, type Confidence } from "@/components/self-mastery/confidence-step";

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}
/** Whether the browser says it is online (true on the server, so the first paint never shows a false "offline"). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

export const RATINGS = [
  { value: 1, label: "Again", hint: "I did not remember" },
  { value: 2, label: "Hard", hint: "I remembered with effort" },
  { value: 3, label: "Good", hint: "I remembered" },
  { value: 4, label: "Easy", hint: "I remembered at once" },
] as const;
type Rating = (typeof RATINGS)[number]["value"];

const MAX_ELAPSED_MS = 10 * 60 * 1000;

/** Milliseconds since the card was shown, at most ten minutes (a card left open in a background tab is not "10 hours of thinking"). */
function elapsedSince(shownAt: number | null): number {
  const now = Date.now();
  return Math.max(0, Math.min(MAX_ELAPSED_MS, now - (shownAt ?? now)));
}

/** An answer to tap: it wraps and grows. max-sm:h-auto because the shared button has a fixed height on phones. */
const WRAPS = "h-auto max-sm:h-auto min-h-11 max-w-full justify-start whitespace-normal py-2 text-left [overflow-wrap:anywhere]";

/** The feed: one idea per full-screen card, a question from a due card every few cards. Moving on from an idea is noted, quietly, so a later visit starts with others; nothing else is saved but an answer to a question. */
export const RANKINGS_FAILED = "Your AI rankings couldn't be loaded just now: ideas are in the usual order.";

export const FOUNDATIONS_FAILED = "What builds on what couldn't be loaded just now: ideas may come before their foundations.";

/** "Not useful": the words of the toast after a lesson is hidden, and after Undo. */
export const HIDDEN_WORDS = "Lesson hidden, with its cards.";
export const SHOWN_AGAIN_WORDS = "Lesson back, with its cards.";
export const HIDE_FAILED = "Couldn't hide that lesson. Try again.";
export const UNHIDE_FAILED = "Couldn't bring that lesson back. Try again.";
export const HIDE_GONE = "That lesson is no longer in your library.";
/** How long the toast stays. */
export const TOAST_MS = 8_000;

/** A card is one screen tall, or taller when its words need it: the feed is then the only thing that scrolls (no scroll bar inside a card).
 * A slide the browser has not laid out counts as one screen. */
function slideAt(el: HTMLElement, index: number): { top: number; height: number } {
  const slides = el.querySelectorAll<HTMLElement>(":scope > ol > li");
  const tall = (i: number) => slides[i]?.offsetHeight || el.clientHeight;
  let top = 0;
  for (let i = 0; i < index; i++) top += tall(i);
  return { top, height: tall(index) };
}

/** The card that holds this height of the feed. */
function slideHolding(el: HTMLElement, y: number, count: number): number {
  let bottom = 0;
  for (let i = 0; i < count; i++) {
    bottom += slideAt(el, i).height;
    if (y < bottom) return i;
  }
  return Math.max(0, count - 1);
}

export function FeedScreen({ items: loaded, rankingsFailed = false, foundationsFailed = false }: { items: FeedItem[]; rankingsFailed?: boolean; foundationsFailed?: boolean }) {
  // the list stays as it was when the screen opened: saving an answer refreshes the page's data (the answered card is no longer due), and a list that
  // followed it would remove the card under the person's eyes, with its "Saved" words, and shift every card after it
  const [items] = useState(loaded);
  const online = useOnline();
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const sessionPromise = useRef<Promise<string> | null>(null);

  // "Not useful": hidden lessons stay in the list (faded, with their questions), so no card moves under the person's eyes
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [toast, setToast] = useState<{ lessonId: string; message: string; undo: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const say = useCallback((next: { lessonId: string; message: string; undo: boolean }) => {
    clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  const mark = useCallback((lessonId: string, on: boolean) => {
    setHidden((before) => {
      const after = new Set(before);
      if (on) after.add(lessonId);
      else after.delete(lessonId);
      return after;
    });
  }, []);

  // the idea that was on screen is noted once the person moves on from it (not the one still on screen when they leave)
  const shown = useRef(0);
  const noted = useRef(new Set<string>());
  useEffect(() => {
    const left = items[shown.current];
    if (shown.current === index) return;
    shown.current = index;
    if (left?.kind !== "lesson" || noted.current.has(left.id)) return;
    noted.current.add(left.id);
    sendQuietly("/api/feed/seen", { lessons: [left.id] });
  }, [index, items]);

  /** The study session answers belong to is opened on the first answer (not when the feed opens: looking alone leaves no trace). */
  const getSessionId = useCallback((): Promise<string> => {
    if (!sessionPromise.current) {
      sessionPromise.current = startFeedSession().then(
        (r) => r.sessionId,
        (e) => {
          sessionPromise.current = null; // a failure may be tried again
          throw e;
        },
      );
    }
    return sessionPromise.current;
  }, []);

  /** The card a button or a key is scrolling to, until the screen gets there. The first frames of a smooth scroll are still nearest the card being left: following them would send the position back and note the card arrived at. A hand on the feed ends it. */
  const heading = useRef<number | null>(null);
  const takeOver = () => {
    heading.current = null;
  };

  const goTo = useCallback(
    (next: number) => {
      const el = scroller.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(items.length - 1, next));
      const { top } = slideAt(el, clamped);
      heading.current = Math.abs(el.scrollTop - top) < 1 ? null : clamped; // already there: nothing will scroll
      el.scrollTo({ top, behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      setIndex(clamped);
    },
    [items.length],
  );

  const hide = async (lessonId: string, at: number) => {
    mark(lessonId, true);
    const out = await runSave(() => hideLesson(lessonId), { failedMessage: HIDE_FAILED, messages: { signedOut: "You were signed out, so the lesson wasn't hidden." } });
    if (out.ok && out.value.status === "hidden") {
      say({ lessonId, message: HIDDEN_WORDS, undo: true });
      // on to the next card: the hidden one stays where it was, faded
      if (at === index && at < items.length - 1) goTo(at + 1);
      return;
    }
    if (out.ok && out.value.status === "gone") return say({ lessonId, message: HIDE_GONE, undo: false });
    mark(lessonId, false);
    say({ lessonId, message: out.ok ? HIDE_FAILED : out.message, undo: false });
  };

  const unhide = async (lessonId: string) => {
    mark(lessonId, false);
    const out = await runSave(() => unhideLesson(lessonId), { failedMessage: UNHIDE_FAILED, messages: { signedOut: "You were signed out, so the lesson is still hidden." } });
    if (out.ok && (out.value.status === "shown" || out.value.status === "gone")) return say({ lessonId, message: out.value.status === "shown" ? SHOWN_AGAIN_WORDS : HIDE_GONE, undo: false });
    mark(lessonId, true);
    say({ lessonId, message: out.ok ? UNHIDE_FAILED : out.message, undo: true });
  };

  const auto = useAutoAdvance(items, index, goTo);
  /** Any touch, key or swipe on the feed pauses auto-advance; the switch itself is left to its own press. */
  const pauseAuto = (e: React.SyntheticEvent) => {
    if (e.target instanceof Element && e.target.closest("[data-auto-switch]")) return;
    auto.takeOver();
  };

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el || el.clientHeight === 0) return;
    const at = slideHolding(el, el.scrollTop + el.clientHeight / 2, items.length);
    if (heading.current !== null && at !== heading.current) return;
    heading.current = null;
    setIndex(at);
  }, [items.length]);

  // The arrow and page keys move one card wherever the focus is on this screen (a person on a computer has clicked nothing yet), except while typing.
  const stopAuto = auto.takeOver;
  useEffect(() => {
    const onArrow = (e: KeyboardEvent) => {
      const step = e.key === "ArrowDown" || e.key === "PageDown" ? 1 : e.key === "ArrowUp" || e.key === "PageUp" ? -1 : 0;
      if (step === 0 || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !scroller.current) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      e.preventDefault();
      heading.current = null;
      stopAuto();
      // a card taller than the screen is read to its end (or back to its start) before the next one comes
      const el = scroller.current;
      const here = slideAt(el, index);
      const rest = step === 1 ? here.top + here.height - (el.scrollTop + el.clientHeight) : el.scrollTop - here.top;
      if (here.height > el.clientHeight + 2 && rest > 2) {
        el.scrollBy({ top: step * Math.min(rest, el.clientHeight * 0.8), behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        return;
      }
      goTo(index + step);
    };
    window.addEventListener("keydown", onArrow);
    return () => window.removeEventListener("keydown", onArrow);
  }, [index, goTo, stopAuto]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    takeOver(); // a key that scrolls by itself (the space bar) is a hand on the feed too
    // Home and End only on the feed itself: on a button or a link inside a card they are left alone
    if (e.target !== e.currentTarget) return;
    if (e.key === "Home") {
      e.preventDefault();
      goTo(0);
    } else if (e.key === "End") {
      e.preventDefault();
      goTo(items.length - 1);
    }
  };

  if (items.length === 0) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center" data-testid="feed-empty">
        <h1 className="text-2xl font-semibold tracking-tight">Feed</h1>
        <p className="text-sm font-medium">Nothing to show yet</p>
        <p className="text-sm text-muted-foreground">Ideas appear here once a book has been added and processed. Questions appear when cards are due.</p>
        <Button asChild size="sm" variant="outline">
          <Link href="/library">Go to your library</Link>
        </Button>
      </div>
    );
  }

  return (
    // the scroll area is as wide as the screen, so its scroll bar sits at the edge; the cards, notes and buttons keep a reading column in the middle
    // full screen, like a short-video app: the feed covers the app's header and nav (as the reader does); the back button leaves it
    <div className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)]" onPointerDownCapture={pauseAuto} onTouchStartCapture={pauseAuto} onWheelCapture={pauseAuto} onKeyDownCapture={pauseAuto}>
      <h1 className="sr-only">Feed</h1>
      <Link
        href="/library"
        aria-label="Leave the feed"
        className="absolute left-2 top-[calc(0.5rem+env(safe-area-inset-top))] z-10 flex size-11 items-center justify-center rounded-full bg-background/70 text-foreground backdrop-blur hover:bg-accent"
        data-testid="feed-leave"
      >
        <ChevronLeft className="size-6" aria-hidden />
      </Link>
      {rankingsFailed ? (
        <p role="status" className="mx-auto mt-3 w-full max-w-2xl px-4 text-sm text-muted-foreground" data-testid="feed-rankings-failed">
          {RANKINGS_FAILED}
        </p>
      ) : null}
      {foundationsFailed ? (
        <p role="status" className="mx-auto mt-3 w-full max-w-2xl px-4 text-sm text-muted-foreground" data-testid="feed-foundations-failed">
          {FOUNDATIONS_FAILED}
        </p>
      ) : null}
      {!online && (
        <p role="status" className="mx-auto mt-3 flex w-[calc(100%-2rem)] max-w-[40rem] items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm" data-testid="feed-offline">
          <WifiOff className="size-4 shrink-0" aria-hidden />
          You are offline. You can read the ideas; answering a question needs a connection.
        </p>
      )}
      <div
        ref={scroller}
        role="region"
        aria-label="Feed"
        tabIndex={0}
        onScroll={onScroll}
        onTouchStart={takeOver}
        onPointerDown={takeOver}
        onWheel={takeOver}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain scroll-smooth outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:scroll-auto"
        data-testid="feed-scroller"
      >
        <ol className="m-0 list-none p-0">
          {items.map((item, i) => {
            const gone = hidden.has(item.kind === "lesson" ? item.id : item.lessonId);
            return (
              <li
                key={item.kind === "lesson" ? `l-${item.id}` : `q-${item.cardId}`}
                aria-label={`${item.kind === "quiz" ? "Question" : "Idea"} ${i + 1} of ${items.length}${gone ? ", hidden" : ""}`}
                // "relative": the screen-reader-only message inside a card is positioned absolutely; without it the page itself grows as tall as the whole feed
                // "pb-[4.5rem]": the room of the floating previous/next buttons. A card that fills the screen ends above them, so its last button can be pressed
                // an idea is a full-screen dark-green slide (the approved mockup)
                className={cn("relative flex min-h-[calc(100dvh-env(safe-area-inset-top))] snap-start items-center justify-center px-4 pt-14", auto.words ? "pb-36" : "pb-[4.5rem]", item.kind === "lesson" && "bg-accent")}
                data-testid="feed-item"
                data-hidden={gone || undefined}
              >
                {item.kind === "lesson" ? (
                  <LessonCard lesson={item} active={i === index} word={auto.wordOn(i)} hidden={gone} onHide={() => void hide(item.id, i)} onUnhide={() => void unhide(item.id)} />
                ) : (
                  <div className={cn("flex w-full justify-center transition-opacity duration-300", gone && "opacity-30")} inert={gone || undefined} data-testid={gone ? "feed-quiz-hidden" : undefined}>
                    <QuizCard quiz={item} otherCards={items.flatMap((o) => (o.kind === "quiz" && o.cardId !== item.cardId ? [o.cardId] : []))} active={i === index} online={online} getSessionId={getSessionId} onNext={() => goTo(i + 1)} isLast={i === items.length - 1} />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      {/* a solid strip as high as the room each card leaves for it: a card taller than the screen scrolls out of sight behind it, never through the buttons,
          and nothing hidden under it can be pressed */}
      <div className="absolute bottom-0 left-1/2 flex w-full max-w-2xl -translate-x-1/2 flex-col items-center gap-2 bg-background px-4 pt-1.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]" data-testid="feed-bar">
        {/* the toast of "Not useful", with its Undo: a live region that is always there, so a screen reader hears it */}
        <div role="status" aria-live="polite" className={cn("flex max-w-md items-center gap-3 rounded-full border border-border bg-card px-4 py-1.5 text-sm shadow-sm", toast ? "" : "sr-only")} data-testid="feed-toast">
          <span>{toast?.message ?? ""}</span>
          {toast?.undo ? (
            <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold text-primary" onClick={() => void unhide(toast.lessonId)}>
              Undo
            </Button>
          ) : null}
        </div>
        {/* always there once the switch is offered, so a screen reader hears the words change */}
        {auto.supported ? (
          <p role="status" className={cn("max-w-md rounded-lg border border-border bg-background/95 px-3 py-1.5 text-center text-xs text-muted-foreground shadow-sm", auto.words ? "" : "sr-only")} data-testid="feed-auto-words">
            {auto.words ?? ""}
          </p>
        ) : null}
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-background/95 px-2 py-1 shadow-sm backdrop-blur">
          <Button type="button" size="icon" variant="ghost" aria-label="Previous card" disabled={index <= 0} onClick={() => goTo(index - 1)}>
            <ChevronUp className="size-4" aria-hidden />
          </Button>
          <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground" aria-live="polite" data-testid="feed-position">
            {Math.min(index + 1, items.length)} / {items.length}
          </span>
          <Button type="button" size="icon" variant="ghost" aria-label="Next card" disabled={index >= items.length - 1} onClick={() => goTo(index + 1)}>
            <ChevronDown className="size-4" aria-hidden />
          </Button>
          {auto.supported ? (
            <Button type="button" size="sm" variant={auto.on ? "default" : "outline"} role="switch" aria-checked={auto.on} onClick={auto.toggle} data-auto-switch className="min-h-11 rounded-full">
              Auto-advance
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The slide's entrance: when a card becomes the one on screen its title, then its sentences one by one, fade and slide up. CSS only; none with reduced motion. */
const ENTER_STEP_MS = 90;
const ENTER_MAX_MS = 1_200;
function enter(active: boolean, step: number): { className: string; style: React.CSSProperties } {
  return {
    className: cn(
      "transition-[opacity,translate] duration-500 ease-out motion-reduce:transition-none",
      active ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100",
    ),
    style: { transitionDelay: active ? `${Math.min(step * ENTER_STEP_MS, ENTER_MAX_MS)}ms` : "0ms" },
  };
}

/** A round button of the slide's right rail. */
const RAIL_BUTTON = "flex size-12 items-center justify-center rounded-full bg-background/50 text-foreground backdrop-blur transition-colors hover:bg-background/80 focus-visible:outline-2 focus-visible:outline-ring";

function LessonCard({ lesson, active = true, word = null, hidden = false, onHide, onUnhide }: { lesson: FeedLesson; active?: boolean; word?: number | null; hidden?: boolean; onHide?: () => void; onUnhide?: () => void }) {
  const slide = lessonSlide(lesson);
  // the order in which the parts come in: the title first, then every sentence of the card in reading order
  let step = 1;
  const lines = (sentences: SlideSentence[]) =>
    sentences.map((s, at) => {
      const e = enter(active, step++);
      const lit = holds(s, word);
      return (
        <Fragment key={s.start}>
          {at > 0 ? " " : null}
          <span className={cn("inline-block rounded-md transition-colors duration-200", e.className, lit && "bg-primary/25 text-foreground")} style={e.style} data-reading={lit || undefined}>
            {s.text}
          </span>
        </Fragment>
      );
    });
  const titleIn = enter(active, 0);
  const titleLit = sentencesOf(slide, "title").some((s) => holds(s, word));
  const quoteLit = [...sentencesOf(slide, "quoteCue"), ...sentencesOf(slide, "quote")].some((s) => holds(s, word));
  const ideaLines = lines(sentencesOf(slide, "idea"));
  const whyLines = lines(sentencesOf(slide, "why"));
  const actionLines = lines(sentencesOf(slide, "action"));
  const quoteIn = enter(active, step++);
  const exampleLines = lines(sentencesOf(slide, "example"));
  return (
    <>
      <article className={cn("flex w-full min-w-0 max-w-[40rem] flex-col gap-5 pl-1 pr-14 [overflow-wrap:anywhere] transition-opacity duration-300 sm:p-8 sm:pr-16", hidden && "opacity-30")} inert={hidden || undefined} data-testid="feed-lesson">
        <p className="line-clamp-2 shrink-0 text-sm text-accent-foreground">{lesson.bookTitle}</p>
        <div className="flex flex-col gap-2">
          <h2 className={cn("rounded-md text-3xl font-extrabold leading-tight tracking-tight transition-colors", titleIn.className, titleLit && "bg-primary/25")} style={titleIn.style} data-reading={titleLit || undefined}>
            {lesson.title}
          </h2>
          {/* the words of this card, which shows less of a lesson than the book page does */}
          <p className="text-xs text-muted-foreground" data-testid="feed-lesson-time">
            {readingTime(countWords([lesson.title, lesson.idea, lesson.why, lesson.action, lesson.quote, lesson.example]))}
          </p>
        </div>
        {lesson.idea ? (
          <section data-testid="feed-lesson-idea">
            <h3 className="mb-2 inline-block rounded-full bg-primary px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary-foreground">The idea</h3>
            <p className="text-lg leading-relaxed">{ideaLines}</p>
          </section>
        ) : null}
        {lesson.why ? (
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Why it works</h3>
            <p className="text-base leading-relaxed">{whyLines}</p>
          </section>
        ) : null}
        {lesson.action ? (
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">What to do</h3>
            <p className="text-base leading-relaxed">{actionLines}</p>
          </section>
        ) : null}
        {lesson.quote ? (
          <section data-testid="feed-lesson-quote" className={cn("rounded-md transition-colors", quoteIn.className, quoteLit && "bg-primary/25")} style={quoteIn.style} data-reading={quoteLit || undefined}>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">From the book</h3>
            <ProvenanceQuote quote={lesson.quote} />
          </section>
        ) : null}
        {lesson.example ? (
          <section data-testid="feed-lesson-example">
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Example</h3>
            <p className="text-base leading-relaxed">{exampleLines}</p>
            <p className="mt-1 text-xs text-muted-foreground">{AI_EXAMPLE_NOTE}</p>
          </section>
        ) : null}
        {lesson.shortened && lesson.bookId ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" data-testid="feed-lesson-short">
            Shortened for the feed.
            <Link href={`/library/${lesson.bookId}#lesson-${lesson.id}`} className="inline-flex min-h-11 items-center underline underline-offset-4">
              Read the whole idea
            </Link>
          </p>
        ) : null}
      </article>
      {/* the right rail of the slide */}
      {onHide && onUnhide ? (
        <div className="absolute right-3 bottom-28 flex flex-col items-center gap-3 sm:right-6" data-testid="feed-rail">
          {hidden ? (
            <button type="button" className={RAIL_BUTTON} aria-label="Undo: show this lesson again" onClick={onUnhide}>
              <RotateCcw className="size-5" aria-hidden />
            </button>
          ) : (
            <button type="button" className={RAIL_BUTTON} aria-label="Not useful: hide this lesson" onClick={onHide}>
              <Trash2 className="size-5" aria-hidden />
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}

type QuizPhase = "asking" | "revealing" | "revealed" | "saving" | "saved" | "unsure";

function QuizCard({ quiz, otherCards, active, online, getSessionId, onNext, isLast }: { quiz: FeedQuiz; otherCards: string[]; active: boolean; online: boolean; getSessionId: () => Promise<string>; onNext: () => void; isLast: boolean }) {
  const [phase, setPhase] = useState<QuizPhase>("asking");
  const [answer, setAnswer] = useState("");
  /** Said before the answer shows; saved with the rating. */
  const [sure, setSure] = useState<Confidence | null>(null);
  /** What the person typed or spoke before seeing the answer (optional); saved with their rating. */
  const [mine, setMine] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [scheduledDays, setScheduledDays] = useState<number | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  /** One-tap choices, only after the person asked for them; "none" = none can be offered. */
  const [choices, setChoices] = useState<string[] | "none" | null>(null);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [tapped, setTapped] = useState<string | null>(null);
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  const askChoices = async () => {
    setMessage(null);
    setSignedOut(false);
    setLoadingChoices(true);
    const failed = "The choices could not be loaded. You can still show the answer.";
    const out = await runSave(() => feedChoices(quiz.cardId, otherCards), { failedMessage: failed, messages: { timeout: failed, unreachable: failed, signedOut: "You were signed out. Nothing was saved." } });
    setLoadingChoices(false);
    if (out.ok) setChoices(out.value ?? "none");
    else {
      setMessage(out.message);
      setSignedOut(out.failure === "signed_out");
    }
  };

  const tap = (choice: string) => {
    setTapped(choice);
    void reveal();
  };

  const reveal = async () => {
    if (sure === null) return;
    setMessage(null);
    setSignedOut(false);
    setPhase("revealing");
    // every call of a server action from a screen goes through runSave (a call that gets no answer ends, and a failure is told in plain words)
    const out = await runSave(() => revealCardAnswer(quiz.cardId), {
      failedMessage: "The answer could not be loaded. Nothing was saved. Try again.",
      messages: {
        timeout: "The answer did not load in time. Nothing was saved. Try again.",
        unreachable: "ULM can't be reached right now. Nothing was saved. Try again in a moment.",
        signedOut: "You were signed out. Nothing was saved.",
      },
    });
    if (!out.ok) {
      setPhase("asking");
      setTapped(null);
      setMessage(out.message);
      setSignedOut(out.failure === "signed_out");
      return;
    }
    setAnswer(out.value);
    setPhase("revealed");
  };

  const rate = async (rating: Rating) => {
    setMessage(null);
    setSignedOut(false);
    setPhase("saving");
    // Two steps: open today's session, then send the grade. Until the grade is SENT nothing can have been saved, so trying again is safe.
    // Once it is sent, any failure may have come after the server saved it (a dropped line looks the same as a refusal), and the database would take
    // a second grade as a second review: so no second try is offered.
    let sent = false;
    let abandoned = false;
    const out = await runSave(
      async () => {
        const sessionId = await getSessionId();
        // the screen already gave up on this try (the session came late): the grade must not be sent behind the person's back
        if (abandoned) throw new Error("this try was given up before the grade was sent");
        sent = true;
        return gradeCard({ cardId: quiz.cardId, sessionId, rating, elapsedMs: elapsedSince(shownAt.current), answeredText: mine, confidence: sure });
      },
      {
        // an answer that arrives after all: the card is done
        onLate: (late) => {
          if (late.ok) {
            setScheduledDays(late.value.scheduledDays);
            setMessage(null);
            setSignedOut(false);
            setPhase("saved");
          }
        },
      },
    );
    if (out.ok) {
      setScheduledDays(out.value.scheduledDays);
      setPhase("saved");
      return;
    }
    abandoned = true;
    setSignedOut(out.failure === "signed_out");
    // never the raw error text (it can carry database words): the words are chosen here, by what the app actually knows
    if (sent) {
      setPhase("unsure");
      setMessage(
        out.failure === "signed_out"
          ? "You were signed out. Your answer may or may not have been saved. Check your Review screen before answering this card again."
          : "Your answer may or may not have been saved. Check your Review screen before answering this card again.",
      );
    } else {
      setPhase("revealed");
      setMessage(
        out.failure === "signed_out"
          ? "You were signed out, so your answer wasn't saved."
          : out.failure === "unreachable"
            ? "ULM can't be reached right now. Nothing was sent. Try again in a moment."
            : "Your answer could not be saved. Nothing was sent. Try again.",
      );
    }
  };

  return (
    <article className="flex w-full min-w-0 max-w-[40rem] flex-col gap-4 rounded-2xl border border-primary/30 bg-card p-5 [overflow-wrap:anywhere] sm:p-8" data-testid="feed-quiz">
      <p className="text-xs font-medium uppercase tracking-wide text-primary">Question</p>
      <h2 className="text-xl font-semibold leading-snug">{quiz.prompt}</h2>

      {phase === "asking" || phase === "revealing" ? (
        <div className="flex flex-col gap-2">
          {/* once choices are offered, an empty box and the note about speaking make room for them (words already typed stay) */}
          {Array.isArray(choices) && !mine ? null : (
            <>
              <p className="text-sm text-muted-foreground">Think of your answer first, then check it.</p>
              <textarea
                value={mine}
                onChange={(e) => setMine(e.target.value)}
                disabled={phase !== "asking"}
                aria-label="Your answer (optional)"
                placeholder="Your answer, if you like. It is saved with your rating."
                rows={3}
                maxLength={ANSWER_BOX_MAX}
                className="w-full shrink-0 rounded-md border border-input bg-transparent px-3 py-2 text-base"
              />
              {mine.length >= ANSWER_BOX_MAX ? <p className="text-xs text-muted-foreground">{boxFullWords(ANSWER_BOX_MAX)}</p> : null}
              {/* heard only on the card in view and only before its answer is asked for */}
              <SpeakAnswer value={mine} onChange={setMine} max={ANSWER_BOX_MAX} stop={!active || phase !== "asking"} />
            </>
          )}
          <ConfidenceStep value={sure} onChange={setSure} disabled={phase !== "asking"} buttonClassName="min-h-11" />
          {sure === null ? <p className="text-center text-sm text-muted-foreground">{SAY_FIRST}</p> : null}
          {Array.isArray(choices) ? (
            <div role="group" aria-label="Choose one answer" className="flex flex-col gap-2">
              {choices.map((c) => (
                <Button key={c} type="button" variant="outline" disabled={!online || phase === "revealing" || sure === null} onClick={() => tap(c)} className={WRAPS}>
                  {c}
                </Button>
              ))}
            </div>
          ) : choices === "none" ? (
            <p className="text-sm text-muted-foreground">No choices can be offered for this question.</p>
          ) : (
            <Button type="button" variant="outline" onClick={askChoices} disabled={!online || phase === "revealing" || loadingChoices}>
              {loadingChoices ? "Loading…" : "Give me choices"}
            </Button>
          )}
          <Button type="button" onClick={reveal} disabled={!online || phase === "revealing" || loadingChoices || sure === null}>
            {phase === "revealing" ? "Loading…" : "Show answer"}
          </Button>
          {!online ? <p className="text-sm text-muted-foreground">You are offline. Answering needs a connection.</p> : null}
        </div>
      ) : null}

      {phase === "revealed" || phase === "saving" ? (
        <div className="flex flex-col gap-3">
          {mine.trim() ? (
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">You wrote</h3>
              <p className="whitespace-pre-wrap text-base leading-relaxed" data-testid="feed-mine">{mine}</p>
            </section>
          ) : null}
          {tapped !== null ? (
            <section data-testid="feed-tapped">
              <p className="text-base font-medium">{sameAnswer(tapped, answer) ? "Right." : "Not this one."}</p>
              {sameAnswer(tapped, answer) ? null : <p className="text-sm text-muted-foreground">You chose: {tapped}</p>}
            </section>
          ) : null}
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Answer</h3>
            <p className="text-base leading-relaxed" data-testid="feed-answer">{answer}</p>
          </section>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm text-muted-foreground">How did you do?</legend>
            <div className="grid grid-cols-2 gap-2">
              {RATINGS.map((r) => (
                <Button key={r.value} type="button" variant={r.value === 3 ? "default" : "outline"} disabled={!online || phase === "saving"} onClick={() => rate(r.value)} title={r.hint} aria-label={`${r.label}: ${r.hint}`}>
                  {r.label}
                </Button>
              ))}
            </div>
          </fieldset>
          {!online ? <p className="text-sm text-muted-foreground">You are offline. Answering needs a connection.</p> : null}
        </div>
      ) : null}

      {phase === "saved" ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Saved. It counts like any other review.</p>
          {scheduledDays !== null ? <p className="text-sm text-muted-foreground">{scheduledDays < 1 ? "This card will come back today." : `This card will come back in ${Math.round(scheduledDays)} ${Math.round(scheduledDays) === 1 ? "day" : "days"}.`}</p> : null}
          {!isLast ? (
            <Button type="button" variant="outline" onClick={onNext}>
              Next card
            </Button>
          ) : null}
        </div>
      ) : null}

      {phase === "unsure" ? (
        <Button asChild type="button" variant="outline">
          <Link href="/review">Open Review</Link>
        </Button>
      ) : null}

      <p role="status" aria-live="polite" className={cn("text-sm", message ? "text-destructive" : "sr-only")} data-testid="feed-message">
        {message ?? ""}
      </p>
      {signedOut ? (
        <p className="text-sm">
          <SignInLink />
        </p>
      ) : null}
    </article>
  );
}
