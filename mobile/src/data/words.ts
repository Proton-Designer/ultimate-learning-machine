// The web's words for the Review screens. They live inside web components the phone can't import, so they are repeated here;
// src/data/__tests__/words.test.ts reads the web's files and fails when one of them changes.
import type { ReplayFailure } from "@/lib/self-mastery/session/offline-queue";
import type { SessionCard } from "@/lib/self-mastery/session/types";
import { FREEZE_BACK_AFTER, type Streak } from "@/lib/self-mastery/streak/rule";
import { LOOK_BACK, MISSES_TO_LIST } from "@/lib/self-mastery/weak-spots/rule";
import { DRILL_MAX } from "@/lib/self-mastery/weak-spots/limits";
import { XP_APPLIED, XP_FREE_RECALL, XP_RECALL, XP_TEST } from "@/lib/self-mastery/xp/rule";
import type { OverconfidenceVerdict } from "@/lib/self-mastery/overconfidence";
import type { DueSummary, FinishSessionResult } from "@/app/(app)/personal/self-mastery-session-actions";

// ---- the session
export const RATING_LABEL = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" } as const;
export const CONFIDENCE_LABEL = { sure: "Sure", think_so: "Think so", guessing: "Guessing" } as const;
export const LOAD_FAILED = "Couldn't load today's session. Check your connection and try again.";
export const DRILL_LOAD_FAILED = "Couldn't load your weak spots. Check your connection and try again.";
export const ANSWERED_ELSEWHERE = "This card was answered somewhere else since this drill started, so this rating wasn't saved.";
export const REVEAL_FAILED = "Couldn't load the answer. Try again.";
export const GRADE_FAILED = "Couldn't save that grade. Try again.";
export const SUMMARY_FAILED = "Session saved, but the summary couldn't load. Your progress is safe.";
export const NOT_SENT = "Your last answer isn't saved yet. It is kept on this device and will be saved when ULM answers.";
export const SIGNED_OUT_KEPT = "You were signed out. Your answers are kept on this device and will be saved when you sign in.";
export const ANSWER_PLACEHOLDER = "Type what you remember. If you don't know, leave it blank.";
export const OWN_WORDS_PROMPT = "Put this lesson in your own words.";
export const OWN_WORDS_PLACEHOLDER = "No wrong answers here: this isn't graded.";

export function lostRatingsMessage(lost: ReplayFailure[], sequence: SessionCard[]): string {
  const nameOf = (cardId: string): string | null => {
    const prompt = sequence.find((c) => c.id === cardId)?.prompt.replace(/\s+/g, " ").trim();
    if (!prompt) return null;
    return `“${prompt.length > 60 ? `${prompt.slice(0, 57).trimEnd()}…` : prompt}”`;
  };
  if (lost.length === 1) {
    const only = lost[0]!;
    const name = nameOf(only.cardId);
    const subject = name ? `Your rating for ${name}` : "An earlier rating";
    return only.classification === "permanent"
      ? `${subject} couldn't be saved. ULM turned it down, so it was dropped. If that card is still due, it will come back in a later session.`
      : `${subject} couldn't be saved after several tries, so it was dropped. If that card is still due, it will come back in a later session.`;
  }
  const first = lost.map((f) => nameOf(f.cardId)).find((n) => n !== null);
  return `${lost.length} ratings couldn't be saved and were dropped${first ? `, for example the one for ${first}` : ""}. If those cards are still due, they will come back in a later session.`;
}

export function winWords(win: NonNullable<FinishSessionResult["effortfulWin"]>): string {
  switch (win.kind) {
    case "recovered_card":
      return "A card you'd struggled with came back clean today.";
    case "comeback":
      return "Good to have you back.";
    case "hard_won_recall":
      return "You stuck with a hard one and got it.";
    case "deck_complete":
      return `Every card in \u201c${win.bookTitle}\u201d has now been reviewed at least once.`;
    case "book_milestone":
      return `\u201c${win.bookTitle}\u201d crossed a real retention milestone.`;
    default:
      return "";
  }
}

// ---- the Review screen
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The session card's two lines, as the web's Start card says them. */
export function sessionCardWords(s: DueSummary): { label: string; waiting: string | null; overLimit: string | null; canStart: boolean } {
  const { sessionDueCount: due, sessionNewCount: fresh } = s;
  const min = `~${s.estimatedMinutes} min`;
  const label =
    due > 0 && fresh > 0
      ? `${due} due + ${fresh} new, ${min}`
      : due > 0
        ? `${plural(due, "card")} due, ${min}`
        : fresh > 0
          ? `${plural(fresh, "new card")} today, ${min}`
          : s.newAllowanceSpent
            ? "Cards done for today"
            : "No cards due today";
  const waiting = s.dueCount - due + (s.newCount - fresh);
  const canStart = due > 0 || fresh > 0;
  const over = !canStart ? s.newCount : 0;
  return {
    label,
    waiting: waiting > 0 ? `${waiting} ${s.newAllowanceSpent && due === 0 ? "new waiting" : "more waiting"}` : null,
    overLimit: over > 0 ? `${over === 1 ? "1 new card is waiting" : `${over} new cards are waiting`}, but you have reached your limit for today. To study more, raise New cards per day in Settings.` : null,
    canStart,
  };
}

export const STREAK_FAILED = "Your streak couldn't be loaded just now. Reload to try again.";
export const STREAK_RULE = `A day counts when you answer a card, a final-test question, or write what you remember. One missed day is covered by a freeze; the freeze is back ${FREEZE_BACK_AFTER} days after the day it covered. A new streak starts with its freeze ready.`;
export function streakWords(s: Streak): string {
  if (s.days === 0) return "Answer one card today to start a streak.";
  if (s.freezeNeeded) return "You missed yesterday. Answer one card today and your freeze covers it.";
  if (!s.today) return "Answer one card today to keep it going.";
  return s.freezeReady ? "Done for today. Your freeze is ready if you miss a day." : "Done for today. Your freeze is used for now.";
}

export const XP_FAILED = "Your points couldn't be loaded just now. Reload to try again.";
export const XP_RULE = [
  `${XP_RECALL} for a card you rate Good or Easy (once a day per card)`,
  `${XP_FREE_RECALL} for an idea you mark as remembered in "Write what you remember" (once a day per idea)`,
  `${XP_APPLIED} for a check-in answered "I do this now" (once per lesson)`,
  `${XP_TEST} for passing a book's final test (once per book)`,
];
export const XP_NOT = "Nothing for swiping, time spent or opening a page.";

export const GOAL_POINTS_FAILED = "The points per goal couldn't be loaded just now. Reload to try again.";
export const GOAL_POINTS_NONE = "No goals yet. Open a book and name the side of yourself it helps.";

export const COMPARE_FAILED = "How your answers turned out against how sure you were couldn't be loaded just now. Reload to try again.";
export const SURE_FAILED = "The ideas you were sure of and missed couldn't be loaded just now. Reload to try again.";
export const SURE_NONE = 'None right now: no idea on your weak spots list has a miss after "Sure".';
export const SURE_ABOUT = 'From your weak spots: ideas you rated Again after saying "Sure", in one of their last 5 answers. Newest first.';
export const TOO_FEW_SURE = 'Too few answers marked "Sure" yet to say how those turn out.';
const pct = (rate: number) => `${Math.round(rate * 100)}%`;
/** What the "How sure you were" card says, line by line. */
export function calibrationWords(v: OverconfidenceVerdict): { lead: string; levels: string[]; definition: string | null } {
  if (v.status === "insufficient_data")
    return { lead: `Not enough yet to compare how sure you were with how it turned out: ${v.sampleSize} of the ${v.minimumRequired} reviews it takes, counting only reviews where you tapped how sure you were.`, levels: [], definition: null };
  const sure = v.buckets.find((b) => b.confidence === "sure");
  const lead =
    v.status === "overconfident"
      ? `When you say "Sure", you remember it ${pct(v.sureActualCorrectRate)} of the time. That feels surer than it is: check those cards a little harder before revealing.`
      : !sure || sure.belowMinimum || sure.actualCorrectRate === null
        ? TOO_FEW_SURE
        : `When you say "Sure", you usually are right: you remember it ${pct(sure.actualCorrectRate)} of the time.`;
  return {
    lead,
    levels: v.buckets.map((b) => `${CONFIDENCE_LABEL[b.confidence]}: ${b.actualCorrectRate === null ? "no reviews yet" : b.belowMinimum ? `${b.sampleSize} so far, too few to read` : `${pct(b.actualCorrectRate)} remembered (${b.sampleSize})`}`),
    definition: `Remembered means you rated it Good or Easy. Based on your last ${v.totalSample} reviews with a confidence tap.`,
  };
}

// ---- weak spots
export const WEAK_FAILED = "Your weak spots couldn't be loaded just now. Reload to try again.";
export const WEAK_RULE = `An idea is listed when you pressed Again on it ${MISSES_TO_LIST} times in its last ${LOOK_BACK} answers, or once after saying you were sure. It leaves when you answer it Good or Easy on a later day.`;
export const DRILL_WORDS = `A drill asks one card for each of up to ${DRILL_MAX} of these ideas, the one you missed most recently. Each answer is an ordinary review and sets that card's next date. Good on a card that isn't due yet moves its date less than Good when it is due; Again brings it back soon, as always.`;
export const WAITING_WORDS = "Answered well since, the same day. It leaves when you answer it well on a later day.";
export const WEAK_NONE = "No weak spots: none of your ideas fits that rule right now.";
export function whyListed(spot: { misses: number; sureMiss: boolean }): string {
  const missed = spot.misses === 1 ? "Missed once" : `Missed ${spot.misses} times`;
  return `${missed} in the last ${LOOK_BACK} answers${spot.sureMiss ? (spot.misses === 1 ? ", after you said you were sure" : ", at least once after you said you were sure") : ""}.`;
}

// ---- the feed
export const RANKINGS_FAILED = "Your AI rankings couldn't be loaded just now: ideas are in the usual order.";
export const FOUNDATIONS_FAILED = "What builds on what couldn't be loaded just now: ideas may come before their foundations.";
export const SAY_FIRST = "Say how sure you are to see the answer.";
export const FEED_EMPTY_TITLE = "Nothing to show yet";
export const FEED_EMPTY = "Ideas appear here once a book has been added and processed. Questions appear when cards are due.";
export const CHOICES_FAILED = "The choices could not be loaded. You can still show the answer.";
export const NO_CHOICES = "No choices can be offered for this question.";
export const THINK_FIRST = "Think of your answer first, then check it.";
export const FEED_PLACEHOLDER = "Your answer, if you like. It is saved with your rating.";
export const FEED_REVEAL_FAILED = "The answer could not be loaded. Nothing was saved. Try again.";
export const FEED_SAVED = "Saved. It counts like any other review.";
export const FEED_NOT_SAVED = "Your answer could not be saved. Nothing was sent. Try again.";
export const FEED_UNSURE = "Your answer may or may not have been saved. Check your Review screen before answering this card again.";
export const FEED_RATINGS = [
  { value: 1, label: "Again", hint: "I did not remember" },
  { value: 2, label: "Hard", hint: "I remembered with effort" },
  { value: 3, label: "Good", hint: "I remembered" },
  { value: 4, label: "Easy", hint: "I remembered at once" },
] as const;
export function comesBack(days: number): string {
  return days < 1 ? "This card will come back today." : `This card will come back in ${Math.round(days)} ${Math.round(days) === 1 ? "day" : "days"}.`;
}
/** Where the feed may come to rest: the top of every card, and, in a card taller than the screen, steps down to its end. */
export function feedStops(heights: number[], screen: number, step = 80): number[] {
  const stops: number[] = [];
  let top = 0;
  for (const h of heights) {
    stops.push(top);
    const end = top + h - screen;
    for (let y = top + step; y < end; y += step) stops.push(y);
    if (end > top) stops.push(end);
    top += h;
  }
  return stops;
}
/** The card that holds this height of the feed. */
export function cardAt(heights: number[], y: number): number {
  let bottom = 0;
  for (let i = 0; i < heights.length; i++) {
    bottom += heights[i]!;
    if (y < bottom) return i;
  }
  return Math.max(0, heights.length - 1);
}
export const FEED_REVEAL_TIMEOUT = "The answer did not load in time. Nothing was saved. Try again.";
export const FEED_REVEAL_UNREACHABLE = "ULM can't be reached right now. Nothing was saved. Try again in a moment.";
export const NOTHING_SAVED_SIGNED_OUT = "You were signed out. Nothing was saved.";
export const CHECK_INS_FAILED = "Check-ins couldn't be loaded just now. Reload to try again.";
/** Saving an answer to a check-in needs the web server: until the phone has a route to it, the answer is given on the web. */
export const CHECK_IN_ON_WEB = "Answer this on the web for now. The phone app can't save a check-in answer yet.";
