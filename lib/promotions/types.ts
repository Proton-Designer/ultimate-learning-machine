/**
 * "Try a lesson": a person picks ONE thing from a lesson to try (a PROMOTION), and a few days later says whether it worked
 * (a VERDICT). The answer is kept with that lesson.
 *
 * Database (lesson_promotions, lesson_verdicts):
 *   - one ACTIVE promotion per lesson per person;
 *   - verdicts are an append-only log: a saved verdict can never be changed or removed;
 *   - "adopted" and "abandoned" end the promotion (a trigger sets retired_at); "still_testing" does not.
 */

/** The three answers, exactly `lesson_verdict` in Postgres. */
export type Verdict = "adopted" | "abandoned" | "still_testing";

export const VERDICTS: readonly Verdict[] = ["adopted", "abandoned", "still_testing"];

/** `adopted` and `abandoned` end the promotion. `still_testing` does not. */
export const TERMINAL_VERDICTS = ["adopted", "abandoned"] as const;

export function isVerdict(value: unknown): value is Verdict {
  return typeof value === "string" && (VERDICTS as readonly string[]).includes(value);
}

/** A lesson with no proposed action has nothing to try, so the "Try this" button is not offered for it. */
export function hasAction(actionTemplate: string | null | undefined): boolean {
  return typeof actionTemplate === "string" && actionTemplate.trim().length > 0;
}

/** An active promotion of one lesson, as the book page needs it. */
export interface PromotionOfLesson {
  id: string;
  acceptedText: string;
  /** The day the check-in is due, already written in the person's own time zone ("Friday, December 5"). */
  dueLabel: string;
}

/** A promotion whose check-in is due, as the check-in card needs it. */
export interface DuePromotion {
  id: string;
  lessonId: string;
  lessonTitle: string;
  acceptedText: string;
  startedLabel: string;
  /** How many times the person already said "still testing". */
  timesDeferred: number;
  /** How many answers this one already has: it says which answer the card on screen is for, so that one is saved once. */
  answered: number;
}

/** One time a lesson was tried that has at least one answer, as the lesson shows it. Dates are in the person's own time zone. */
export interface LessonTry {
  id: string;
  acceptedText: string;
  startedLabel: string;
  /** Oldest first. */
  answers: { verdict: Verdict; dateLabel: string; whatHappened: string | null }[];
}

/** Every action returns this shape: a failure is a value with a message a person can act on, never a thrown error. */
export type ActionResult<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; message: string };
