// The Review screen and its session, on the phone: the web's own session building, scheduling, saving and rules (lib/, run as the signed-in person).
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  fetchCurrentCardState,
  finishSession,
  getDueSummary,
  loadDrillSession,
  loadTodaysSession,
  logSelfExplanation,
  revealCardAnswer,
  revealLessonContext,
  type DueSummary,
  type FinishSessionResult,
} from "@/app/(app)/personal/self-mastery-session-actions";
import { buildCardSequence, rollNextInterstitialGap } from "@/components/self-mastery/session/build-card-sequence";
import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import type { LessonContext } from "@/lib/self-mastery/session/build-session";
import { enqueuePendingReview, replayPendingReviews, type QueueStorageAdapter, type ReplayFailure } from "@/lib/self-mastery/session/offline-queue";
import type { BuiltSession, SessionCard } from "@/lib/self-mastery/session/types";
import { supabase } from "@/lib/supabase";
import { ANSWERED_ELSEWHERE, lostRatingsMessage, NOT_SENT, SIGNED_OUT_KEPT } from "./words";

export { buildCardSequence, finishSession, getDueSummary, loadDrillSession, loadTodaysSession, logSelfExplanation, rollNextInterstitialGap };
export type { BuiltSession, DueSummary, FinishSessionResult, LessonContext, SessionCard };

export type Rating = 1 | 2 | 3 | 4;
export type Confidence = "sure" | "think_so" | "guessing";

/** Ratings waiting to be saved are kept on the phone, as the web keeps them in the browser. */
export const phoneQueue: QueueStorageAdapter = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
};

/** The answer, fetched only after the person has tried (and the lesson's "why" and "try this", which may be missing). */
export async function reveal(card: Pick<SessionCard, "id" | "lessonId">): Promise<{ answer: string; context: LessonContext | null }> {
  const [answer, context] = await Promise.all([revealCardAnswer(card.id), revealLessonContext(card.lessonId).catch(() => null)]);
  return { answer, context };
}

export interface Graded {
  /** false when this rating was not saved and never will be. */
  counted: boolean;
  /** A line to show over the next card, or null. */
  notice: string | null;
  /** Ratings the queue gave up on, in plain words, or null. */
  lost: string | null;
}

const isLostRating = (f: ReplayFailure) => f.classification === "permanent" || f.classification === "transient-exhausted";

export interface GradeInput {
  card: SessionCard;
  rating: Rating;
  elapsedMs: number;
  answeredText: string;
  confidence: Confidence | null;
  /** The AI's feedback on this answer, if it had arrived when the person rated. */
  ai?: { feedback: string; suggestedRating: 1 | 2 | 3 | 4 | null } | null;
}

/**
 * One rating, saved the way the web's session saves it: the card's state is read, the next one worked out here with the same scheduler and settings,
 * the rating put in the phone's queue and the queue sent. Throws when the card's state can't be read: nothing was kept, the same buttons stay.
 */
export async function grade(built: BuiltSession, sequence: SessionCard[], input: GradeInput, deps: { now?: () => Date; id?: () => string } = {}): Promise<Graded> {
  const { card, rating } = input;
  const state = await fetchCurrentCardState(card.id);
  if (card.repsAtLoad !== undefined && (state?.reps ?? 0) !== card.repsAtLoad) return { counted: false, notice: ANSWERED_ELSEWHERE, lost: null };
  const now = deps.now?.() ?? new Date();
  const scheduler = getScheduler(built.settings.desiredRetention, built.fsrsWeights ?? undefined);
  const { card: next } = computeNextState(scheduler, toFsrsCard(state, now), rating, now);
  await enqueuePendingReview(phoneQueue, {
    id: (deps.id ?? uuid)(),
    cardId: card.id,
    rating,
    elapsedMs: input.elapsedMs,
    answeredText: input.answeredText,
    aiFeedback: input.ai?.feedback ?? null,
    aiSuggestedRating: input.ai?.suggestedRating ?? null,
    confidence: input.confidence,
    nextState: toRpcNextState(next),
  });
  return flush(built.session.id, sequence, card.id);
}

/** Sends whatever is waiting. Never throws: what couldn't go stays on the phone and is said. */
export async function flush(sessionId: string, sequence: SessionCard[], cardId?: string): Promise<Graded> {
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return { counted: true, notice: SIGNED_OUT_KEPT, lost: null };
    const result = await replayPendingReviews(supabase as Parameters<typeof replayPendingReviews>[0], phoneQueue, sessionId);
    const lost = result.failures.filter(isLostRating);
    return {
      counted: !(cardId && lost.some((f) => f.cardId === cardId)),
      notice: result.failures.some((f) => f.classification === "transient-retrying") ? NOT_SENT : null,
      lost: lost.length > 0 ? lostRatingsMessage(lost, sequence) : null,
    };
  } catch {
    return { counted: true, notice: NOT_SENT, lost: null };
  }
}

/** A made-up unique id for a queued rating (it only has to be unique in this phone's queue). */
function uuid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}
