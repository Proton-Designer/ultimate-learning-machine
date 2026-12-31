"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Car, Mic, Sparkles, Target, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SpeakAnswer } from "@/components/shared/speak-answer";
import { useDictationSupported } from "@/components/shared/use-dictation";
import { useNaturalVoice } from "@/components/shared/use-natural-voice";
import { ANSWER_BOX_MAX, boxFullWords, type SpeechProblem } from "@/lib/client/speech";
import { formatClock } from "@/lib/business/format-elapsed";
import { startTimer, pauseTimer, resumeTimer, elapsedMs, type TimerState } from "@/lib/self-mastery/session/timer";
import { getScheduler, toFsrsCard, computeNextState, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import {
  enqueuePendingReview,
  replayPendingReviews,
  localStorageAdapter,
  type ReplayFailure,
} from "@/lib/self-mastery/session/offline-queue";
import { createClient } from "@/lib/supabase/client";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import { buildCardSequence, rollNextInterstitialGap } from "./build-card-sequence";
import {
  loadTodaysSession,
  loadDrillSession,
  loadTrainingSession,
  revealCardAnswer,
  revealLessonContext,
  fetchCurrentCardState,
  finishSession,
  logSelfExplanation,
  revalidateAfterReview,
  type FinishSessionResult,
} from "@/app/(app)/personal/self-mastery-session-actions";
import { getAnswerFeedback, getCardFeedbackState, markCardFeedbackSeen } from "@/app/(app)/personal/answer-feedback-actions";
import type { AnswerFeedback } from "@/lib/self-mastery/answer-feedback-parse";
import type { FeedbackState } from "@/lib/self-mastery/feedback-notes";
import type { LessonContext } from "@/lib/self-mastery/session/build-session";
import type { BuiltSession, SessionCard } from "@/lib/self-mastery/session/types";
import { studyMethodLabel } from "@/lib/self-mastery/study-methods";
import { ConfidenceStep, type Confidence } from "../confidence-step";
import { DrivingMode } from "./driving-mode";

type Rating = 1 | 2 | 3 | 4;

const RATING_LABEL: Record<Rating, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };

type Phase = "loading" | "error" | "empty" | "card" | "revealed" | "self_explain" | "finishing" | "complete";

/**
 * The full-screen retrieval session — warm-up -> due (interleaved) -> new ->
 * closer, with a self-explanation interstitial every 4-6 cards. Built on the
 * a radix Dialog (full-screen takeover, focus trap, body-scroll-lock for free) in its OWN provider-free component:
 * no app-wide context, since review sessions are opened on demand from the Review page and need no persistent
 * minimized presentation elsewhere.
 *
 * 🔴 THE non-negotiable invariant lives one layer down, in
 * lib/self-mastery/session/build-session.ts's hydrateQueueCards/
 * fetchCardAnswer split — this component only ever holds an `answer` string
 * in state AFTER calling revealCardAnswer, which only fires after the user
 * has committed an attempt (tapped "Reveal"). There is no code path here
 * that could show an answer before that tap, because there is no answer
 * to show until that fetch runs.
 */
export function RetrievalSessionOverlay({ open, onClose, drill = false, training = false }: { open: boolean; onClose: () => void; /** A drill of the weak spots, not today's queue. */ drill?: boolean; /** The training track, not today's queue. */ training?: boolean }) {
  // Mounted only while open, so every opening starts from a fresh state and loads its session once.
  return open ? <SessionOverlayBody onClose={onClose} kind={training ? "training" : drill ? "drill" : "today"} /> : null;
}

const LOAD_FAILED = "Couldn't load today's session. Check your connection and try again.";
const DRILL_LOAD_FAILED = "Couldn't load your weak spots. Check your connection and try again.";
type SessionKind = "today" | "drill" | "training";
const WORDS: Record<SessionKind, { failed: string; loading: string; none: string; noneMore: string }> = {
  today: { failed: LOAD_FAILED, loading: "Loading today's session...", none: "No cards due today.", noneMore: "You're caught up on cards." },
  drill: { failed: DRILL_LOAD_FAILED, loading: "Loading your weak spots...", none: "No weak spots to drill right now.", noneMore: "You're caught up." },
  training: { failed: "Couldn't load your training. Check your connection and try again.", loading: "Loading your training...", none: "Training cards are done for today.", noneMore: "New practices start again tomorrow." },
};
/** A drill's card that has a newer answer than the drill knows of (another tab or device): nothing is saved for it. */
export const ANSWERED_ELSEWHERE = "This card was answered somewhere else since this drill started, so this rating wasn't saved.";

/** Milliseconds of thinking time on the current card. Module-level so event handlers read the clock outside render. */
/** A rating the queue gave up on for good: refused for ever (permanent) or dropped after too many tries that were not an outage (transient-exhausted). */
function isLostRating(f: ReplayFailure): boolean {
  return f.classification === "permanent" || f.classification === "transient-exhausted";
}

/**
 * The plain words for lost ratings. Never the database's own error text (it can repeat values from the answer and means nothing to a person):
 * only which card (by its prompt, shortened) and what happened. The session goes on; the card is not marked reviewed, so if it is still due it
 * comes back in a later session.
 */
function lostRatingsMessage(lost: ReplayFailure[], sequence: SessionCard[]): string {
  const nameOf = (cardId: string): string | null => {
    const prompt = sequence.find((c) => c.id === cardId)?.prompt.replace(/\s+/g, " ").trim();
    if (!prompt) return null;
    return `\u201c${prompt.length > 60 ? `${prompt.slice(0, 57).trimEnd()}\u2026` : prompt}\u201d`;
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

/** Where this browser keeps the "Voice answers" switch, one per person. */
export const voiceAnswersKey = (userId: string) => `ulm.voice-answers.v1:${userId}`;
export const VOICE_ANSWERS_DENIED = "Voice answers are off: your browser didn't allow the microphone. You can allow it in your browser's settings for this site, then turn voice answers on again.";
export const VOICE_ANSWERS_NO_MIC = "Voice answers are off: no working microphone was found.";
export const VOICE_ANSWERS_HINT = "Voice answers: listening starts on every card. Say \u201cshow answer\u201d to see the answer.";

function readVoiceAnswers(userId: string): boolean {
  try {
    return window.localStorage.getItem(voiceAnswersKey(userId)) === "on";
  } catch {
    return false;
  }
}
function writeVoiceAnswers(userId: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(voiceAnswersKey(userId), "on");
    else window.localStorage.removeItem(voiceAnswersKey(userId));
  } catch {
    // this browser won't keep it: the switch still works for this session
  }
}

/** The prompt of the "in your own words" step: names the lesson when its title is known. */
export function ownWordsPrompt(title: string | null | undefined): string {
  const t = title?.trim();
  return t ? `Explain \u201c${t}\u201d in one sentence. Not graded.` : "Put this lesson in your own words. Not graded.";
}

function thinkingMs(timer: TimerState): number {
  return elapsedMs(timer, Date.now());
}

function SessionOverlayBody({ onClose, kind }: { onClose: () => void; kind: SessionKind }) {
  const drill = kind === "drill";
  const words = WORDS[kind];
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  // Not a failure: the last answer is kept on this device and goes to ULM as soon as it answers (see handleGrade).
  const [notice, setNotice] = useState<{ text: string; signedOut: boolean } | null>(null);
  const [built, setBuilt] = useState<BuiltSession | null>(null);
  // The cards of today's session, in the order they are asked (warm-up, due, new, closer last).
  const [sequence, setSequence] = useState<SessionCard[]>([]);
  const [cardIndex, setCardIndex] = useState(0);
  const [answeredText, setAnsweredText] = useState("");
  const [confidence, setConfidence] = useState<Confidence | null>(null);
  const [revealedAnswer, setRevealedAnswer] = useState<string | null>(null);
  // The lesson's "why it works" / "try this" — read-only, same content
  // book-detail-view.tsx already shows. Fetched alongside revealCardAnswer
  // (Promise.all in handleReveal), never before it, for the same reason:
  // a "why"/"application" prompt can be testing exactly this content. Its
  // own failure never blocks reveal -- see handleReveal's .catch(() => null).
  const [lessonContext, setLessonContext] = useState<LessonContext | null>(null);
  // Written feedback on the typed answer. null is the normal, permanent state for most people (no key, provider down,
  // spend limit reached, malformed reply) and renders as nothing at all: no empty state, no prompt to add a key.
  // Fired and forgotten after reveal, never awaited before the grade buttons: a second opinion, never a gate.
  const [aiFeedback, setAiFeedback] = useState<AnswerFeedback | null>(null);
  // No key but a connected agent ("feedback later"): this answer is queued for the agent, and feedback the agent already
  // attached to EARLIER answers on this card shows here. Neither ever gates, delays or pre-selects a grade.
  const [feedbackQueued, setFeedbackQueued] = useState(false);
  const [agentFeedback, setAgentFeedback] = useState<FeedbackState | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [explanationText, setExplanationText] = useState("");
  /** The title of the lesson the "in your own words" step is about (the card just graded), when it is known. */
  const [explainTitle, setExplainTitle] = useState<string | null>(null);
  /** Voice answers: one switch for the whole session, remembered on this device for this person. */
  const canListen = useDictationSupported();
  const [voiceAnswers, setVoiceAnswers] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [driving, setDriving] = useState(false);
  // asked early, so driving mode starts with the natural voice when the person has an OpenAI key
  useNaturalVoice();
  const [completion, setCompletion] = useState<FinishSessionResult | null>(null);
  /** Ratings lost for good (this pass or earlier ones), shown until the person dismisses the message. One entry per queued answer. */
  const [lostRatings, setLostRatings] = useState<ReplayFailure[]>([]);
  function noteLostRatings(failures: ReplayFailure[]) {
    const lost = failures.filter(isLostRating);
    if (lost.length === 0) return;
    setLostRatings((prev) => [...prev, ...lost.filter((f) => !prev.some((p) => p.id === f.id))]);
  }

  // Set to a real start the moment a card shows (see the effects below); only read in handlers and timers.
  const timerRef = useRef<TimerState>(startTimer(0));
  const [elapsedLabel, setElapsedLabel] = useState(() => formatClock(0));
  /** Cards graded since this screen opened: the summary shows the larger of this and the database's count (a grade still waiting in the offline queue is not in the database yet). */
  const [gradedThisOpen, setGradedThisOpen] = useState(0);
  const nextInterstitialAtRef = useRef(rollNextInterstitialGap());
  const cardsSinceInterstitialRef = useRef(0);

  const currentCard = sequence[cardIndex] ?? null;
  // The card on screen, kept current by an effect: a feedback request the person abandoned (graded first, moved on or
  // closed the overlay) is dropped when it arrives, so it can never paint onto a different card's screen.
  const activeCardIdRef = useRef<string | null>(null);
  const currentCardId = currentCard?.id ?? null;
  useEffect(() => {
    activeCardIdRef.current = currentCardId;
  }, [currentCardId]);
  // Load today's session when the overlay opens — start_session itself resumes an
  // incomplete same-local-date session rather than creating a duplicate, so this is
  // safe (and correct) to do on every open, including "mid-session resume after a cold start."
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // The long limit (it builds the whole queue), but the screen never waits for ever. Opening it again is safe (it resumes today's session).
        const loaded = await runSave(() => (kind === "training" ? loadTrainingSession() : kind === "drill" ? loadDrillSession() : loadTodaysSession()), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
        if (cancelled) return;
        if (!loaded.ok) {
          setError(loaded.failure === "failed" ? WORDS[kind].failed : loaded.message);
          setPhase("error");
          return;
        }
        const result = loaded.value;
        setBuilt(result);
        setVoiceAnswers(readVoiceAnswers(result.session.userId));
        const seq = buildCardSequence(result.plan);
        setSequence(seq);
        setPhase(seq.length === 0 ? "empty" : "card");
        timerRef.current = startTimer(Date.now());
      } catch {
        if (!cancelled) {
          setError(WORDS[kind].failed);
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind]);

  // Pause the recall timer while the tab is backgrounded — "thinking time,"
  // not wall-clock time (session-screen-spec.md §0's mechanism argument
  // applies to measurement too: counting backgrounded time would overstate
  // effort that didn't happen).
  useEffect(() => {
    function handleVisibility() {
      timerRef.current =
        document.visibilityState === "hidden"
          ? pauseTimer(timerRef.current, Date.now())
          : resumeTimer(timerRef.current, Date.now());
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  // A new card's prompt just showed -- start its own clock fresh.
  useEffect(() => {
    if (phase === "card") timerRef.current = startTimer(Date.now());
  }, [phase, cardIndex]);

  // Flush any reviews left queued from an earlier interrupted session
  // (app closed mid-offline-stretch) the moment today's session id is
  // known, and again on every reconnect while the overlay is open —
  // catches the case where the user keeps grading offline for a while and
  // the browser regains connectivity mid-session, not just at the very end.
  useEffect(() => {
    if (!built) return;
    const sessionId = built.session.id;
    function flush() {
      const browserClient = createClient();
      void replayPendingReviews(browserClient, localStorageAdapter, sessionId).then((result) => {
        if (result.succeeded.length > 0) void revalidateAfterReview();
        noteLostRatings(result.failures);
      });
    }
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [built]);

  function resetCardInputs() {
    setElapsedLabel(formatClock(0));
    setAnsweredText("");
    setConfidence(null);
    setRevealedAnswer(null);
    setLessonContext(null);
    setAiFeedback(null);
    setFeedbackQueued(false);
    setAgentFeedback(null);
  }

  function setVoice(on: boolean, note: string | null = null) {
    setVoiceAnswers(on);
    setVoiceNote(note);
    if (built) writeVoiceAnswers(built.session.userId, on);
  }
  function handleListenProblem(problem: SpeechProblem) {
    if (!voiceAnswers) return;
    if (problem === "denied") setVoice(false, VOICE_ANSWERS_DENIED);
    else if (problem === "no_microphone") setVoice(false, VOICE_ANSWERS_NO_MIC);
  }

  /** `spokenText`: the box as it stands after a spoken "show answer" (the state may not have caught up yet). */
  async function handleReveal(spokenText?: string) {
    if (!currentCard) return;
    setError(null);
    setIsSubmitting(true);
    try {
      // lessonContext's own fetch is caught independently -- it's optional
      // display content, not part of the reveal invariant's success/failure
      // path, so a failure here must never block or error out the reveal
      // the way a failed revealCardAnswer does.
      const revealed = await runSave(
        () => Promise.all([revealCardAnswer(currentCard.id), revealLessonContext(currentCard.lessonId).catch(() => null)]),
      );
      if (!revealed.ok) {
        setError(revealed.failure === "failed" ? "Couldn't load the answer. Try again." : revealed.message);
        setIsSubmitting(false);
        return;
      }
      const [answer, context] = revealed.value;
      setRevealedAnswer(answer);
      setLessonContext(context);
      setPhase("revealed");
    } catch {
      setError("Couldn't load the answer. Try again.");
      setIsSubmitting(false);
      return;
    }
    setIsSubmitting(false);

    // Fired AFTER reveal only: it sends the correct answer to a third party, so any earlier call would leak the answer
    // before the person commits. Never awaited: the grade buttons are live whether or not this ever resolves.
    const requestedCardId = currentCard.id;
    const requestedAnswer = spokenText ?? answeredText;
    getAnswerFeedback(requestedCardId, requestedAnswer)
      .then((feedback) => {
        if (activeCardIdRef.current !== requestedCardId) return; // abandoned: the person already moved on
        if (feedback && "queued" in feedback) setFeedbackQueued(true);
        else setAiFeedback(feedback);
      })
      .catch(() => {
        // A rejected request is the same as null: render nothing.
      });
    // Feedback an agent attached to earlier answers on this card, and whether one is still on its way. Display-only.
    getCardFeedbackState(requestedCardId)
      .then((state) => {
        if (activeCardIdRef.current !== requestedCardId) return;
        setAgentFeedback(state);
        const fresh = state.notes.filter((n) => n.isNew).map((n) => n.id);
        if (fresh.length > 0) void markCardFeedbackSeen(fresh).catch(() => {});
      })
      .catch(() => {});
  }

  /** `counted: false` for a rating that could not be saved for good: the session moves on, but "You reviewed N cards" does not include it. */
  function advanceToNextCardOrInterstitial(counted = true) {
    cardsSinceInterstitialRef.current += 1;
    if (counted) setGradedThisOpen((n) => n + 1);
    // the card just graded is the one the "in your own words" step asks about
    const gradedLessonTitle = lessonContext?.title ?? null;
    resetCardInputs();
    const isLastCard = cardIndex + 1 >= sequence.length;
    // A self-explanation interstitial falls every 4-6 cards, right after grading one
    // (`currentCard` is still the graded card here: cardIndex has not advanced yet).
    if (!isLastCard && currentCard && cardsSinceInterstitialRef.current >= nextInterstitialAtRef.current) {
      cardsSinceInterstitialRef.current = 0;
      nextInterstitialAtRef.current = rollNextInterstitialGap();
      setExplanationText("");
      setExplainTitle(gradedLessonTitle);
      setPhase("self_explain");
      return;
    }
    if (isLastCard) {
      void handleFinish();
      return;
    }
    setCardIndex((i) => i + 1);
    setPhase("card");
  }

  /**
   * Grading always goes through enqueue-then-immediate-replay, online or
   * offline — never a direct one-shot RPC call. This is deliberate, not
   * belt-and-suspenders: it means there is exactly ONE code path that
   * submits a review (this one), so the retry/dead-letter logic in
   * offline-queue.ts is exercised on every single grade, not just the rare
   * offline case that would otherwise be the only thing testing it.
   *
   * FSRS is computed HERE, client-side, via the same fsrs-scheduler.ts the
   * server uses — not through the gradeCard Server Action — for a reason
   * that isn't about performance: a Server Action's thrown error is
   * redacted to a generic message in a production build, which would
   * silently defeat offline-queue.ts's retry classifier (it string-matches
   * submit_review's REAL Postgres error text, which only survives over a
   * direct Supabase client call). See fetchCurrentCardState/gradeCard's own
   * comments in self-mastery-session-actions.ts.
   *
   * A failed save lands in this function's `catch`, which sets a visible
   * error and never calls `advanceToNextCardOrInterstitial()`, so
   * `answeredText`/`confidence` stay exactly as the person left them and
   * the same Grade buttons are still live for a retry: never a silent drop.
   */
  async function handleGrade(rating: Rating) {
    if (!currentCard || !built) return;
    setError(null);
    setNotice(null);
    setIsSubmitting(true);
    let counted = true; // false when this rating was lost for good (see below)
    try {
      {
        // Step 1, reading the card's current state: nothing is queued yet, so failing here (or getting no answer) is a plain error and a
        // second try is the same as the first.
        const fetched = await runSave(() => fetchCurrentCardState(currentCard.id));
        if (!fetched.ok) {
          setError(fetched.failure === "failed" ? "Couldn't save that grade. Try again." : fetched.message);
          return; // not advancing: answeredText and confidence stay, and the same Grade buttons are still live
        }
        const currentState = fetched.value;
        // Counted once: a drill's card answered elsewhere since the drill was made gets no second rating from here. (Two sends at the very same moment
        // are held by the database: only one next answer of a card is accepted.)
        if (currentCard.repsAtLoad !== undefined && (currentState?.reps ?? 0) !== currentCard.repsAtLoad) {
          setNotice({ text: ANSWERED_ELSEWHERE, signedOut: false });
          advanceToNextCardOrInterstitial(false);
          return;
        }
        // built.settings.desiredRetention, not the default -- read fresh at
        // grade time from the already-resolved session (see
        // fsrs-scheduler.ts's header comment for why this call site is
        // specifically immune to the mount-order trap ULM's own version had).
        // With the person's fitted weights, which came with the session: the server schedules with both.
        const scheduler = getScheduler(built.settings.desiredRetention, built.fsrsWeights ?? undefined);
        const now = new Date();
        const { card: nextCard } = computeNextState(scheduler, toFsrsCard(currentState, now), rating, now);

        // Whatever is in aiFeedback right now: set if it arrived before this tap, null if the person graded first. The
        // suggested rating is a HINT beside the buttons, never a preselection or a stand-in for `rating`: an invented
        // number would feed a real review grade and corrupt the schedule in an append-only table.
        await enqueuePendingReview(localStorageAdapter, {
          id: crypto.randomUUID(),
          cardId: currentCard.id,
          rating,
          elapsedMs: thinkingMs(timerRef.current),
          answeredText,
          aiFeedback: aiFeedback?.feedback ?? null,
          aiSuggestedRating: aiFeedback?.suggestedRating ?? null,
          confidence,
          nextState: toRpcNextState(nextCard),
        });

        // Step 2, sending it. From here the grade is QUEUED on this device, so a send that gets no answer is NOT retried by grading again (that
        // would queue a second review of the same card, which can land twice). It is the offline case: the queue sends it, verified against what
        // the database already holds, when ULM answers (every reconnect, and the next time the session opens), and the session keeps moving.
        const browserClient = createClient();
        const sent = await runSave(() => replayPendingReviews(browserClient, localStorageAdapter, built.session.id));
        if (!sent.ok) {
          setNotice({
            text:
              sent.failure === "signed_out"
                ? "You were signed out. Your answers are kept on this device and will be saved when you sign in."
                : sent.failure === "unreachable"
                  ? "ULM can't be reached right now. Your last answer is kept on this device and will be saved when it answers."
                  : "ULM didn't answer in time. Your last answer may not have been saved yet: it is kept on this device and will be sent when ULM answers.",
            signedOut: sent.failure === "signed_out",
          });
        } else {
          const result = sent.value;
          // Lost for good (refused for ever, or given up on after too many tries): never counted in "You reviewed N cards". A rating that is only
          // waiting in the queue on this device (transient-retrying) still is: it will be sent.
          if (result.failures.some((f) => f.cardId === currentCard.id && isLostRating(f))) counted = false;
          // Rare, and by definition unrecoverable by retrying -- say so in plain words (never the database's text) rather than silently
          // dropping the attempt, but don't block the session over one card.
          noteLostRatings(result.failures);
          // ULM answered "no" to nothing here, it just did not take the answer yet: it waits in the queue (for as long as an outage lasts) and the person is told so.
          if (result.failures.some((f) => f.classification === "transient-retrying")) {
            setNotice({ text: "Your last answer isn't saved yet. It is kept on this device and will be saved when ULM answers.", signedOut: false });
          }
          if (!result.failures.some((f) => f.classification === "permanent")) void revalidateAfterReview();
        }
        // transient-retrying is NOT an error from the user's point of view —
        // this is the offline case working as designed: the attempt is
        // safely queued and will replay on the next reconnect, and the
        // session keeps moving. Nothing here blocks on it.
      }
      advanceToNextCardOrInterstitial(counted);
    } catch {
      setError("Couldn't save that grade. Try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSelfExplanationSubmit(skip: boolean) {
    if (!currentCard || !built) return;
    setIsSubmitting(true);
    try {
      // Ungraded and never blocking: bounded so a silent server cannot hold the session here either.
      await runSave(() =>
        logSelfExplanation({
          lessonId: currentCard.lessonId,
          sessionId: built.session.id,
          prompt: ownWordsPrompt(explainTitle),
          response: skip ? null : explanationText.trim() || null,
        }),
      );
    } catch {
      // Ungraded, never blocking -- a failed log shouldn't strand the
      // session. Continue regardless; nothing here is scored.
    } finally {
      setIsSubmitting(false);
    }
    const isLastCard = cardIndex + 1 >= sequence.length;
    if (isLastCard) {
      void handleFinish();
      return;
    }
    setCardIndex((i) => i + 1);
    setPhase("card");
  }

  async function handleFinish() {
    if (!built) return;
    setPhase("finishing");
    try {
      // complete_session is idempotent (safe to call twice), so a second try after "may not have been saved" cannot double anything.
      const finished = await runSave(() => finishSession(built.session.id), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
      if (!finished.ok) {
        setError(finished.failure === "signed_out" ? finished.message : "Session saved, but the summary couldn't load. Your progress is safe.");
        setPhase("error");
        return;
      }
      setCompletion(finished.value);
      setPhase("complete");
    } catch {
      setError("Session saved, but the summary couldn't load. Your progress is safe.");
      setPhase("error");
    }
  }

  // A ticking clock for the label above the card: it reads the thinking timer once a second while a card is on screen.
  useEffect(() => {
    if (phase !== "card" && phase !== "revealed") return;
    const id = setInterval(() => setElapsedLabel(formatClock(thinkingMs(timerRef.current))), 1000);
    return () => clearInterval(id);
  }, [phase, cardIndex]);

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            onClose();
          }}
          aria-label="Retrieval session"
          className={cn(
            // scroll-pb: something reached with the keyboard is not left under the rating bar
            "fixed inset-0 z-[60] flex flex-col overflow-y-auto scroll-pb-28 bg-background p-6 text-foreground outline-none",
            "duration-200 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none"
          )}
        >
          <DialogPrimitive.Title className="sr-only">Retrieval session</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Full-screen spaced-repetition review session.
          </DialogPrimitive.Description>

          <div className="flex w-full items-center justify-between">
            <span className="font-mono text-sm tabular-nums text-muted-foreground" title="Thinking time on this card" data-testid="card-clock">
              {!driving && (phase === "card" || phase === "revealed") ? elapsedLabel : null}
            </span>
            {(phase === "card" || phase === "revealed") && !driving ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {canListen ? (
                  <Button
                    type="button"
                    variant={voiceAnswers ? "default" : "outline"}
                    size="sm"
                    className="min-h-11"
                    aria-pressed={voiceAnswers}
                    data-testid="voice-answers-toggle"
                    onClick={() => setVoice(!voiceAnswers)}
                  >
                    <Mic aria-hidden className="size-4" /> Voice answers: {voiceAnswers ? "on" : "off"}
                  </Button>
                ) : null}
                <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setDriving(true)}>
                  <Car aria-hidden className="size-4" /> Driving mode
                </Button>
              </div>
            ) : null}
            <Button type="button" variant="ghost" size="icon" aria-label="Close session" onClick={onClose}>
              <X />
            </Button>
          </div>

          {/* A transient, dismissible banner -- distinct from the full-page
              "error" phase below, which is for a load/finish failure that
              blocks the whole session. This is for a single grade that
              couldn't be saved (session-screen-spec.md: a permanent
              submit_review failure) -- real, but must not strand the rest
              of the session over one card. */}
          {voiceNote && !driving && phase !== "error" && (
            <div role="status" data-testid="voice-answers-note" className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
              <span>{voiceNote}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setVoiceNote(null)}>
                <X className="size-3.5" />
              </Button>
            </div>
          )}
          {notice && phase !== "error" && (
            <div role="status" data-testid="grade-queued-notice" className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
              <span>
                {notice.text}
                {notice.signedOut ? (
                  <>
                    {" "}
                    <SignInLink />
                  </>
                ) : null}
              </span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setNotice(null)}>
                <X className="size-3.5" />
              </Button>
            </div>
          )}
          {lostRatings.length > 0 && phase !== "error" && (
            <div
              role="alert"
              data-testid="lost-rating-notice"
              className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <span>{lostRatingsMessage(lostRatings, sequence)}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss lost rating message" onClick={() => setLostRatings([])}>
                <X className="size-3.5" />
              </Button>
            </div>
          )}
          {error && phase !== "error" && (
            <div
              role="alert"
              className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <span>{error}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setError(null)}>
                <X className="size-3.5" />
              </Button>
            </div>
          )}

          <div className="flex flex-1 flex-col items-center justify-center gap-6 py-8">
            {phase === "loading" && <p className="text-muted-foreground">{words.loading}</p>}

            {phase === "error" && (
              <div className="flex flex-col items-center gap-4 text-center">
                <p className="text-muted-foreground">{error}</p>
                <Button type="button" variant="outline" onClick={onClose}>
                  Close
                </Button>
              </div>
            )}

            {phase === "empty" && (
              <div className="flex flex-col items-center gap-2 text-center">
                <p className="text-lg font-medium">{words.none}</p>
                <p className="text-sm text-muted-foreground">{words.noneMore}</p>
                <Button type="button" variant="outline" className="mt-4" onClick={onClose}>
                  Close
                </Button>
              </div>
            )}

            {driving && (phase === "card" || phase === "revealed") && (
              <DrivingMode cards={sequence.slice(cardIndex)} onExit={() => setDriving(false)} />
            )}

            {!driving && (phase === "card" || phase === "revealed") && currentCard && (
              <div className="flex w-full max-w-xl flex-col gap-4 [overflow-wrap:anywhere]">
                <p className="text-center text-xs uppercase tracking-[0.2em] text-muted-foreground">
                  {drill ? "Weak spot" : currentCard.reason === "warm_up" ? "Warm-up" : currentCard.reason === "new" ? "New" : "Due"}
                </p>
                <p className="text-center text-xl font-medium">{currentCard.prompt}</p>

                <div className="flex min-w-0 flex-col gap-2">
                  <textarea
                    value={answeredText}
                    onChange={(e) => setAnsweredText(e.target.value)}
                    disabled={phase === "revealed"}
                    placeholder="Type what you remember. If you don't know, leave it blank."
                    rows={4}
                    maxLength={ANSWER_BOX_MAX}
                    className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-70"
                  />
                  {phase === "card" && answeredText.length >= ANSWER_BOX_MAX ? <p className="text-xs text-muted-foreground">{boxFullWords(ANSWER_BOX_MAX)}</p> : null}
                  {/* gone with the card, and cut the moment its answer is asked for: nothing is heard into an answer already given */}
                  {phase === "card" && (
                    <SpeakAnswer
                      key={`${cardIndex}:${currentCard.id}:${voiceAnswers ? "voice" : "tap"}`}
                      value={answeredText}
                      onChange={setAnsweredText}
                      max={ANSWER_BOX_MAX}
                      stop={isSubmitting}
                      autoStart={voiceAnswers}
                      onReveal={voiceAnswers ? (text) => void handleReveal(text) : undefined}
                      onProblem={handleListenProblem}
                    />
                  )}
                  {phase === "card" && voiceAnswers ? <p className="text-xs text-muted-foreground">{VOICE_ANSWERS_HINT}</p> : null}
                </div>

                {phase === "card" && (
                  <>
                    <ConfidenceStep value={confidence} onChange={setConfidence} />
                    <Button type="button" size="lg" disabled={isSubmitting} onClick={() => void handleReveal()}>
                      Reveal answer
                    </Button>
                  </>
                )}

                {phase === "revealed" && (
                  <>
                    <div className="rounded-lg border border-border/40 bg-card p-4">
                      <p className="text-xs text-muted-foreground">Answer</p>
                      <p className={cn("mt-1", kind === "training" && "whitespace-pre-line")}>{revealedAnswer}</p>
                    </div>
                    {/* Read-only -- the same mechanism/action_template
                        book-detail-view.tsx already shows, surfaced here on
                        the card that taught them. No promotion flow, no
                        "try this" button; that's Phase 4. Absent for any
                        lesson missing one or both fields (a real state --
                        never fabricated), and absent entirely while its own
                        fetch is still in flight or failed. */}
                    {lessonContext?.mechanism && (
                      <div className="flex gap-2.5 rounded-lg border border-border/40 bg-card p-4">
                        <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="flex flex-col gap-0.5">
                          <p className="text-xs font-medium text-muted-foreground">Why it works</p>
                          <p className="text-sm text-foreground">{lessonContext.mechanism}</p>
                        </div>
                      </div>
                    )}
                    {lessonContext?.actionTemplate && (
                      <div className="flex gap-2.5 rounded-lg border border-border/40 bg-card p-4">
                        <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="flex flex-col gap-0.5">
                          <p className="text-xs font-medium text-muted-foreground">Try this</p>
                          <p className="text-sm text-foreground">{lessonContext.actionTemplate}</p>
                        </div>
                      </div>
                    )}
                    {/* Only what actually landed before this paint: no key, a provider error, a reached limit or an
                        abandoned request render nothing here. A hint, never a preselection. */}
                    {aiFeedback && (
                      <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
                        <p>{aiFeedback.feedback}</p>
                        {aiFeedback.suggestedRating && <p className="mt-1 text-xs text-muted-foreground">AI suggests: {RATING_LABEL[aiFeedback.suggestedRating]}</p>}
                      </div>
                    )}
                    {(feedbackQueued || agentFeedback?.pending) && (
                      <p data-testid="agent-feedback-pending" className="text-xs text-muted-foreground">
                        Your agent will add feedback on its next run. It will show here the next time you open this card.
                      </p>
                    )}
                    {agentFeedback && agentFeedback.notes.length > 0 && (
                      <div data-testid="agent-feedback-notes" className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
                        <p className="text-xs font-medium text-muted-foreground">Feedback from your agent on an earlier answer</p>
                        {agentFeedback.notes.map((n) => (
                          <div key={n.id} className="flex flex-col gap-0.5">
                            <p className="text-xs text-muted-foreground">You wrote: &ldquo;{n.attempt.length > 120 ? `${n.attempt.slice(0, 119)}…` : n.attempt}&rdquo;</p>
                            <p>{n.feedback}</p>
                            {n.suggestedRating ? <p className="text-xs text-muted-foreground">Suggested then: {RATING_LABEL[n.suggestedRating as Rating]} (your call)</p> : null}
                            {n.sourceLabel ? <p className="text-xs text-muted-foreground/80">{n.sourceLabel}</p> : null}
                          </div>
                        ))}
                      </div>
                    )}
                    {/* stays at the foot of the screen while a long answer is read; -bottom-6 and the negative side margin undo the window's own padding */}
                    <div className="sticky -bottom-6 z-10 -mx-6 -mb-3 grid grid-cols-4 gap-2 bg-background px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-testid="rating-bar">
                      {([1, 2, 3, 4] as const).map((r) => (
                        <Button key={r} type="button" variant="outline" className="min-h-11" disabled={isSubmitting} onClick={() => handleGrade(r)}>
                          {RATING_LABEL[r]}
                        </Button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {phase === "self_explain" && currentCard && (
              <div className="flex w-full max-w-xl flex-col gap-4">
                <p className="text-center text-xs uppercase tracking-[0.2em] text-muted-foreground">
                  In your own words
                </p>
                <p className="text-center text-lg [overflow-wrap:anywhere]" data-testid="own-words-prompt">
                  {ownWordsPrompt(explainTitle)}
                </p>
                <textarea
                  value={explanationText}
                  onChange={(e) => setExplanationText(e.target.value)}
                  placeholder="No wrong answers here: this isn't graded."
                  rows={4}
                  className="rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
                <div className="flex justify-center gap-2">
                  <Button type="button" variant="ghost" disabled={isSubmitting} onClick={() => handleSelfExplanationSubmit(true)}>
                    Skip
                  </Button>
                  <Button type="button" disabled={isSubmitting} onClick={() => handleSelfExplanationSubmit(false)}>
                    Continue
                  </Button>
                </div>
              </div>
            )}

            {phase === "finishing" && <p className="text-muted-foreground">Finishing up...</p>}

            {phase === "complete" && completion && (
              <div className="flex flex-col items-center gap-3 text-center">
                <p className="text-lg font-medium">Session complete.</p>
                <p className="text-sm text-foreground" data-testid="cards-reviewed">
                  {(() => {
                    const n = Math.max(completion.cardsReviewed, gradedThisOpen);
                    return `You reviewed ${n} card${n === 1 ? "" : "s"}.`;
                  })()}
                </p>
                {completion.streakDays !== null && (
                  <>
                    <p className="font-mono text-4xl font-semibold tabular-nums">{completion.streakDays}</p>
                    <p className="text-sm text-muted-foreground">day streak</p>
                  </>
                )}
                {completion.effortfulWin && <EffortfulWinCallout win={completion.effortfulWin} />}
                {completion.studyMethods.length > 0 && (
                  <p className="text-xs text-muted-foreground">{completion.studyMethods.map(studyMethodLabel).join(" · ")}</p>
                )}
                <p className="text-sm text-muted-foreground">
                  {completion.dueTomorrow > 0
                    ? `${completion.dueTomorrow} card${completion.dueTomorrow === 1 ? "" : "s"} due tomorrow.`
                    : "No cards due tomorrow yet."}
                </p>
                <Button type="button" className="mt-4" onClick={onClose}>
                  Done
                </Button>
              </div>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function EffortfulWinCallout({ win }: { win: NonNullable<FinishSessionResult["effortfulWin"]> }) {
  switch (win.kind) {
    case "recovered_card":
      return <p className="max-w-sm text-sm">A card you&apos;d struggled with came back clean today.</p>;
    case "comeback":
      return <p className="max-w-sm text-sm">Good to have you back.</p>;
    case "hard_won_recall":
      return <p className="max-w-sm text-sm">You stuck with a hard one and got it.</p>;
    case "deck_complete":
      return <p className="max-w-sm text-sm">Every card in &ldquo;{win.bookTitle}&rdquo; has now been reviewed at least once.</p>;
    case "book_milestone":
      return <p className="max-w-sm text-sm">&ldquo;{win.bookTitle}&rdquo; crossed a real retention milestone.</p>;
    default:
      return null;
  }
}
