"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, SkipForward, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWakeLock } from "@/components/reader/use-wake-lock";
import { useNaturalVoice } from "@/components/shared/use-natural-voice";
import { revealCardAnswer } from "@/app/(app)/personal/self-mastery-session-actions";
import { runSave } from "@/lib/client/run-save";
import type { SpeechBackend } from "@/lib/reader/narration";
import { createNaturalVoiceBackend, fallbackNote, type FallbackReason } from "@/lib/reader/natural-voice-backend";
import { createWebSpeechBackend } from "@/lib/reader/web-speech-backend";
import { sentenceGroups } from "@/lib/tts/sentence-groups";
import { DEFAULT_TTS_VOICE } from "@/lib/tts/voices";
import type { SessionCard } from "@/lib/self-mastery/session/types";

/** Thinking time between the question and its answer. */
export const DRIVING_THINK_MS = 6_000;
/** A short breath after an answer, before the next question. */
export const DRIVING_GAP_MS = 1_500;

export const DRIVING_NO_RATINGS = "Driving mode only reads. Nothing is rated, so these cards stay due for a normal session.";
export const DRIVING_CANNOT_READ = "This browser can't read aloud, so driving mode can't run here.";
export const DRIVING_DONE = "That was the last card. Nothing was rated, so these cards are still due.";
export const DRIVING_ANSWER_FAILED = "The answer couldn't be loaded.";

type Step = "question" | "thinking" | "answer" | "gap" | "done";

/**
 * Listen-only review for the car: reads the question, waits DRIVING_THINK_MS, reads the answer, then goes on to the next card by
 * itself. Big Pause / Next / Stop buttons. NOTHING is rated or saved here (no grade is ever enqueued), so every card stays due.
 * The answer is asked for only after the question was read and the thinking time began, the same "attempt first" order as the
 * normal screen. Keeps the screen awake while it runs. Reads with the natural voice when the person has an OpenAI key.
 */
export function DrivingMode({
  cards,
  onExit,
  makeBackend,
  loadAnswer,
}: {
  cards: SessionCard[];
  onExit: () => void;
  /** Tests: the speech engine. */
  makeBackend?: (onFallback: (reason: FallbackReason) => void) => SpeechBackend | null;
  /** Tests: where answers come from. */
  loadAnswer?: (cardId: string) => Promise<string | null>;
}) {
  const natural = useNaturalVoice();
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<Step>("question");
  const [paused, setPaused] = useState(false);
  const [fallback, setFallback] = useState<FallbackReason | null>(null);
  const [cannotRead, setCannotRead] = useState(false);

  const backendRef = useRef<SpeechBackend | null>(null);
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answers = useRef(new Map<string, Promise<string | null>>());
  const live = useRef({ natural, makeBackend, loadAnswer });
  useEffect(() => {
    live.current = { natural, makeBackend, loadAnswer };
  });

  const backend = (): SpeechBackend | null => {
    if (backendRef.current) return backendRef.current;
    const { makeBackend: make, natural: useNatural } = live.current;
    backendRef.current = make
      ? make(setFallback)
      : useNatural === true
        ? createNaturalVoiceBackend({ fallback: createWebSpeechBackend(), onFallback: setFallback })
        : createWebSpeechBackend();
    return backendRef.current;
  };

  const answerFor = (cardId: string): Promise<string | null> => {
    let found = answers.current.get(cardId);
    if (!found) {
      const load = live.current.loadAnswer;
      found = load
        ? load(cardId).catch(() => null)
        : runSave(() => revealCardAnswer(cardId)).then((r) => (r.ok ? r.value : null), () => null);
      answers.current.set(cardId, found);
    }
    return found;
  };

  const halt = useCallback(() => {
    generation.current++;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    backendRef.current?.cancel();
  }, []);

  /** Reads `text` a few sentences at a time; `then` runs when all of it was read (or the engine failed: the drive goes on). */
  const say = (gen: number, text: string, then: () => void) => {
    const engine = backend();
    if (!engine) {
      setCannotRead(true);
      return;
    }
    const groups = sentenceGroups(text);
    const opts = { rate: 1, voiceUri: null, ttsVoice: DEFAULT_TTS_VOICE };
    const next = (i: number) => {
      if (gen !== generation.current) return;
      if (i >= groups.length) return then();
      const ahead = groups[i + 1];
      engine.speak(groups[i]!, opts, {
        onBoundary: () => {},
        onEnd: () => next(i + 1),
        onError: (code) => {
          if (code === "interrupted" || code === "canceled") return;
          next(i + 1);
        },
      });
      if (ahead) engine.prepare?.(ahead, opts);
    };
    next(0);
  };

  const wait = (gen: number, ms: number, then: () => void) => {
    timer.current = setTimeout(() => {
      timer.current = null;
      if (gen === generation.current) then();
    }, ms);
  };

  /** Runs card `i` from its question: question, thinking time, answer, a breath, then the next card. */
  const runCard = (i: number) => {
    halt();
    const gen = generation.current;
    const card = cards[i];
    setIndex(i);
    if (!card) {
      setStep("done");
      return;
    }
    setStep("question");
    say(gen, card.prompt, () => {
      setStep("thinking");
      const answer = answerFor(card.id); // asked for only now: the question has been read
      wait(gen, DRIVING_THINK_MS, () => {
        void answer.then((text) => {
          if (gen !== generation.current) return;
          setStep("answer");
          say(gen, text ? `Answer: ${text}` : DRIVING_ANSWER_FAILED, () => {
            setStep("gap");
            wait(gen, DRIVING_GAP_MS, () => runCard(i + 1));
          });
        });
      });
    });
  };
  const runRef = useRef(runCard);
  useEffect(() => {
    runRef.current = runCard;
  });

  // starts as soon as it appears (the "Driving mode" tap), and stops everything when it goes away
  useEffect(() => {
    runRef.current(0);
    return halt;
  }, [halt]);

  useWakeLock(step !== "done" && !paused && !cannotRead);

  const pause = () => {
    halt();
    setPaused(true);
  };
  const resume = () => {
    setPaused(false);
    runCard(index); // from the question again: half an answer heard before the pause is not much use
  };
  const next = () => {
    setPaused(false);
    runCard(index + 1);
  };
  const stop = () => {
    halt();
    onExit();
  };

  const card = cards[index];
  const note = fallbackNote(fallback ?? (natural === false ? "no_key" : null));
  const words =
    step === "done"
      ? DRIVING_DONE
      : paused
        ? "Paused."
        : step === "question"
          ? "Reading the question…"
          : step === "thinking"
            ? "Think of the answer…"
            : step === "answer"
              ? "Reading the answer…"
              : "Next card…";

  return (
    <div className="flex w-full max-w-xl flex-1 flex-col gap-6" data-testid="driving-mode">
      <div className="flex flex-col gap-1 text-center">
        <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Driving mode</p>
        <p className="text-sm text-muted-foreground" data-testid="driving-count">
          {step === "done" ? `${cards.length} of ${cards.length}` : `Card ${index + 1} of ${cards.length}`}
        </p>
      </div>
      {cannotRead ? (
        <p role="status" className="text-center">
          {DRIVING_CANNOT_READ}
        </p>
      ) : (
        <>
          {card && step !== "done" ? <p className="text-center text-xl font-medium [overflow-wrap:anywhere]">{card.prompt}</p> : null}
          <p role="status" aria-live="polite" className="text-center text-lg" data-testid="driving-status">
            {words}
          </p>
        </>
      )}
      <div className="mt-auto grid grid-cols-3 gap-3">
        {paused ? (
          <Button type="button" size="lg" className="min-h-20 flex-col gap-1 text-lg" disabled={step === "done" || cannotRead} onClick={resume}>
            <Play aria-hidden className="size-6" /> Resume
          </Button>
        ) : (
          <Button type="button" size="lg" className="min-h-20 flex-col gap-1 text-lg" disabled={step === "done" || cannotRead} onClick={pause}>
            <Pause aria-hidden className="size-6" /> Pause
          </Button>
        )}
        <Button type="button" size="lg" variant="outline" className="min-h-20 flex-col gap-1 text-lg" disabled={step === "done" || cannotRead} onClick={next}>
          <SkipForward aria-hidden className="size-6" /> Next
        </Button>
        <Button type="button" size="lg" variant="outline" className="min-h-20 flex-col gap-1 text-lg" onClick={stop}>
          <Square aria-hidden className="size-6" /> Stop
        </Button>
      </div>
      <p className="text-center text-xs text-muted-foreground">{DRIVING_NO_RATINGS}</p>
      {note ? (
        <p className="text-center text-xs text-muted-foreground" data-testid="driving-voice-note">
          {note}
        </p>
      ) : null}
    </div>
  );
}
