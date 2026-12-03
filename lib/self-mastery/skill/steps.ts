/**
 * The skill tree's steps (card F6): how far one lesson has come, worked out ONLY from what is already saved about the person's own answers and check-ins.
 * Opening a page, reading or scrolling never counts.
 *
 *   seen        one of its questions has been answered (a card has a state other than "new")
 *   understood  its why question(s) were last answered Good or Easy (the rule of session/level-up.ts); a lesson without a why question: its recall question(s)
 *   recalled    understood, and a recall question went well AGAIN on a later day: its latest review of a card that had already graduated (state_before
 *               "review", at least 20 hours after the one before) was Good or Easy, and the memory is still likely (the book page's estimate, 70% or more)
 *   applied     at a check-in on a "Try this" of the lesson the person answered "I do this now"
 *
 * A step can go DOWN: Again or Hard takes it back, and a recall that has faded shows as understood. Applied does not fade: it is something the person does
 * (and its cards are paused from then on). Pure: no database, no clock of its own.
 */
import { cardRetrievability } from "@/lib/self-mastery/memory-strength";
import type { DbCardState } from "@/lib/self-mastery/fsrs-scheduler";
import { FIRST_STEP_TYPES, PASSED_RATING } from "@/lib/self-mastery/session/level-up";

export const STEPS = [
  { key: "new", word: "Not started" },
  { key: "seen", word: "Seen" },
  { key: "understood", word: "Understood" },
  { key: "recalled", word: "Recalled" },
  { key: "applied", word: "Applied" },
] as const;
export type Step = 0 | 1 | 2 | 3 | 4;
export type StepKey = (typeof STEPS)[number]["key"];

export const RECALL_TYPES: readonly string[] = FIRST_STEP_TYPES.filter((t) => t !== "why");
/** Below this estimated chance of remembering, a recall has faded. */
export const FADED_BELOW = 0.7;
/** A second answer counts as "on a later day" only this long after the one before. */
export const SPACING_MS = 20 * 60 * 60 * 1000;

export interface AnsweredState extends DbCardState {
  lastRating: number | null;
}
export interface ReviewRow {
  rating: number;
  stateBefore: string | null;
  at: number;
}
export interface CardFacts {
  type: string;
  /** null: never answered. */
  state: AnsweredState | null;
  /** This card's reviews, any order; needed only for recall cards that look passed. */
  reviews: readonly ReviewRow[];
}
export interface LessonProgress {
  step: Step;
  /** Why it is not "recalled" although it was or nearly was. */
  note: "faded" | "missed" | null;
  hasCards: boolean;
  hasWhy: boolean;
  hasRecall: boolean;
  /** The lesson has an action, so "Try this" is offered on it. */
  canTry: boolean;
}

const passed = (c: CardFacts) => c.state !== null && c.state.state !== "new" && (c.state.lastRating ?? 0) >= PASSED_RATING;
/** The card looks recalled: graduated, and last answered well. Its reviews then decide whether that was on a later day. */
export const looksRecalled = (c: { type: string; state: AnsweredState | null }) => RECALL_TYPES.includes(c.type) && c.state?.state === "review" && (c.state.lastRating ?? 0) >= PASSED_RATING;

function wentWellAgain(reviews: readonly ReviewRow[]): boolean {
  const newest = [...reviews].sort((a, b) => b.at - a.at);
  const i = newest.findIndex((r) => r.stateBefore === "review");
  if (i < 0) return false;
  const again = newest[i]!;
  const before = newest[i + 1];
  return again.rating >= PASSED_RATING && before !== undefined && again.at - before.at >= SPACING_MS;
}

export function lessonProgress(cards: readonly CardFacts[], opts: { applied: boolean; canTry: boolean }, now: Date): LessonProgress {
  const why = cards.filter((c) => c.type === "why");
  const recall = cards.filter((c) => RECALL_TYPES.includes(c.type));
  const facts = { hasCards: cards.length > 0, hasWhy: why.length > 0, hasRecall: recall.length > 0, canTry: opts.canTry };
  if (opts.applied) return { ...facts, step: 4, note: null };
  if (!cards.some((c) => c.state !== null && c.state.state !== "new")) return { ...facts, step: 0, note: null };
  const asked = why.length > 0 ? why : recall;
  if (asked.length === 0 || !asked.every(passed)) return { ...facts, step: 1, note: null };
  const again = recall.filter((c) => looksRecalled(c) && wentWellAgain(c.reviews));
  if (again.some((c) => cardRetrievability(c.state, now) >= FADED_BELOW)) return { ...facts, step: 3, note: null };
  if (again.length > 0) return { ...facts, step: 2, note: "faded" };
  return { ...facts, step: 2, note: recall.some((c) => c.state?.state === "relearning") ? "missed" : null };
}

export interface NextStep {
  text: string;
  /** Where to do it; null when there is nothing to open. */
  to: "review" | "lesson" | null;
}

const TRY: NextStep = { text: "Use it: open the lesson, press Try this, and at the check-in answer “I do this now”.", to: "lesson" };

/** What moves this lesson up next, in plain words. */
export function nextStep(p: LessonProgress): NextStep {
  if (p.step === 4) return { text: "Top step: you said you do this now.", to: null };
  const orTry = (why: string): NextStep => (p.canTry ? { text: `${why} ${TRY.text}`, to: "lesson" } : { text: `${why} It has nothing to try either.`, to: null });
  if (p.step === 3) return p.canTry ? TRY : { text: "This lesson has no action to try, so this is its top step.", to: null };
  if (!p.hasCards) return orTry("It has no questions.");
  if (p.step === 0) return { text: "Answer one of its questions in a review.", to: "review" };
  if (!p.hasWhy && !p.hasRecall) return orTry("It has no why or recall question.");
  if (p.step === 1) return { text: p.hasWhy ? "Answer its why question Good or Easy." : "Answer its recall question Good or Easy.", to: "review" };
  if (!p.hasRecall) return orTry("It has no recall question.");
  if (p.note === "faded") return { text: "Its recall has faded: review it and answer Good or Easy.", to: "review" };
  if (p.note === "missed") return { text: "Its recall question was missed: get it right again on a later day.", to: "review" };
  return { text: "Get its recall question right again on a later day, when it comes up.", to: "review" };
}
