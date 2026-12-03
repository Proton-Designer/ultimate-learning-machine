"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { NOT_SENT } from "@/lib/ai/not-sent";
import { runSave, SLOW_SAVE_TIMEOUT_MS, type SaveProblem } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import { SpeakAnswer } from "@/components/shared/speak-answer";
import { EXPLANATION_MAX_CHARS } from "@/lib/self-mastery/action-input";
import { getTeachableLessons, submitTeachBack, getLessonFeedbackState, markLessonFeedbackSeen, type TeachableLesson, type SubmitTeachBackResult } from "@/app/(app)/personal/teach-back-actions";
import type { FeedbackState } from "@/lib/self-mastery/feedback-notes";
import { GRADE_WORDS } from "@/lib/self-mastery/teach-back-grade";

export const NO_GRADE = "No grade could be read from your AI's answer. Its feedback is below.";
export const GRADE_NOTE = "This is your AI's opinion and can be wrong. The grade isn't saved and changes no review date or score.";

const OUTCOME_MESSAGE: Record<string, string> = {
  too_short: "Write a bit more — at least a couple of sentences of your own explanation.",
  no_key: "Add an AI key in Settings to use this.",
  limit: "You've reached your AI spending limit for this month. This works again when the month turns over.",
  not_sent: `${NOT_SENT} Your explanation is still here: try again.`,
  unavailable: "AI evaluation isn't available right now — try again shortly.",
  parse_failed: "Couldn't evaluate that — try again, or pick a different lesson.",
  failed: "That didn't go through. Your explanation is still here: try again.",
  queued: "Saved. Your agent will add feedback on its next run; it will show here the next time you open this lesson.",
};

/**
 * Explain it back: pick a ready book, pick one of its active lessons, write your own explanation, get the AI's grade,
 * gap feedback and probing follow-up questions back in one evaluation (lib/self-mastery/teach-back.ts explains why this is
 * one call, not an open-ended chat). Standalone, not part of the review session overlay. A failed call never clears
 * what was typed.
 */
export function TeachBackPanel({ books }: { books: { id: string; title: string }[] }) {
  const [bookId, setBookId] = useState<string | null>(null);
  const [lessons, setLessons] = useState<TeachableLesson[] | null>(null);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [explanation, setExplanation] = useState("");
  const [result, setResult] = useState<SubmitTeachBackResult | { outcome: "failed"; problem?: SaveProblem } | null>(null);
  // Feedback an agent attached to earlier explanations of the picked lesson ("feedback later"), and whether one is still on its way.
  const [agentFeedback, setAgentFeedback] = useState<FeedbackState | null>(null);
  const [lessonsError, setLessonsError] = useState(false);
  const [isPending, startTransition] = useTransition();
  // What is picked RIGHT NOW. An answer that arrives after the person picked something else is for a different book or lesson and is
  // dropped: it must not show under the wrong pick (and a lesson's feedback notes must not be marked as seen when they were never shown).
  const pickedBook = useRef<string | null>(null);
  const pickedLesson = useRef<string | null>(null);

  if (books.length === 0) return null;
  // the server takes at most this many; a longer text is not sent, so that nothing is cut off unsaid
  const over = explanation.trim().length - EXPLANATION_MAX_CHARS;

  function pickBook(id: string) {
    pickedBook.current = id;
    pickedLesson.current = null;
    setBookId(id);
    setLessonId(null);
    setLessons(null);
    setResult(null);
    setLessonsError(false);
    startTransition(async () => {
      const outcome = await runSave(() => getTeachableLessons(id));
      if (pickedBook.current !== id) return; // another book was picked meanwhile: these lessons belong to the first one
      if (outcome.ok) setLessons(outcome.value);
      else setLessonsError(true);
    });
  }

  function pickLesson(id: string) {
    pickedLesson.current = id;
    setLessonId(id);
    setExplanation("");
    setResult(null);
    setAgentFeedback(null);
    getLessonFeedbackState(id)
      .then((state) => {
        if (pickedLesson.current !== id) return; // another lesson was picked meanwhile: not shown, so NOT marked as seen either
        setAgentFeedback(state);
        const fresh = state.notes.filter((n) => n.isNew).map((n) => n.id);
        if (fresh.length > 0) void markLessonFeedbackSeen(fresh).catch(() => {});
      })
      .catch(() => {});
  }

  function handleSubmit() {
    if (!lessonId) return;
    const forLesson = lessonId;
    startTransition(async () => {
      // The AI check can take a while (the long limit), but never for ever. A call that fails or gets no answer keeps what was typed and says so.
      // Submitting again asks the AI again (nothing of yours is stored twice by the in-app path; on the agent-queue path a repeat could queue a
      // second job, which only adds a second feedback note). It is never a rating or a book.
      const outcome = await runSave(() => submitTeachBack(forLesson, explanation), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
      if (pickedLesson.current !== forLesson) return; // the result of another lesson's explanation: not shown here
      setResult(outcome.ok ? outcome.value : { outcome: "failed", problem: { failure: outcome.failure, message: outcome.message } });
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4 [overflow-wrap:anywhere]">
      <h3 className="text-sm font-medium">Explain it back</h3>
      <p className="text-xs text-muted-foreground">Explain a lesson in your own words — get a grade, honest gap feedback and probing questions from your AI.</p>

      <div className="flex flex-wrap gap-2">
        {books.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => pickBook(b.id)}
            aria-pressed={bookId === b.id}
            className={`rounded-full border px-3 py-1.5 text-xs transition-colors max-sm:min-h-11 ${
              bookId === b.id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:border-border hover:text-foreground"
            }`}
          >
            {b.title}
          </button>
        ))}
      </div>

      {bookId && lessons === null && !lessonsError && <p className="text-xs text-muted-foreground">Loading lessons…</p>}
      {bookId && lessonsError && (
        <p role="alert" className="text-xs text-muted-foreground">
          Couldn&apos;t load the lessons. Pick the book again to retry.
        </p>
      )}
      {bookId && lessons !== null && lessons.length === 0 && <p className="text-xs text-muted-foreground">No lessons ready to teach back on yet.</p>}
      {bookId && lessons !== null && lessons.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {lessons.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => pickLesson(l.id)}
              aria-pressed={lessonId === l.id}
              className={`rounded-full border px-3 py-1.5 text-xs transition-colors max-sm:min-h-11 ${
                lessonId === l.id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:border-border hover:text-foreground"
              }`}
            >
              {l.title}
            </button>
          ))}
        </div>
      )}

      {lessonId && (
        <div className="flex flex-col gap-2">
          <textarea
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            aria-label="Your explanation"
            placeholder="Explain this lesson in your own words, as if teaching someone else…"
            rows={4}
            className="w-full rounded-md border border-input bg-transparent p-2 text-sm"
          />
          {over > 0 ? (
            <p className="text-xs text-destructive" data-testid="explanation-over">
              {over} characters more than can be sent ({EXPLANATION_MAX_CHARS}). Shorten it; nothing is cut off by itself.
            </p>
          ) : null}
          <SpeakAnswer key={lessonId} value={explanation} onChange={setExplanation} max={EXPLANATION_MAX_CHARS} stop={isPending} />
          <button
            type="button"
            disabled={isPending || explanation.trim().length === 0 || over > 0}
            onClick={handleSubmit}
            className="self-start rounded-md border border-border px-3 py-1.5 text-xs hover:border-border disabled:opacity-50 max-sm:min-h-11"
          >
            {isPending ? "Evaluating…" : "Submit"}
          </button>
        </div>
      )}

      {lessonId && agentFeedback && agentFeedback.pending && result?.outcome !== "queued" && (
        <p data-testid="agent-feedback-pending" className="text-xs text-muted-foreground">
          Your agent will add feedback on your earlier explanation on its next run.
        </p>
      )}
      {lessonId && agentFeedback && agentFeedback.notes.length > 0 && (
        <div data-testid="agent-feedback-notes" className="flex flex-col gap-2 rounded-lg border border-border p-3 text-xs">
          <span className="font-medium">Feedback from your agent on an earlier explanation</span>
          {agentFeedback.notes.map((n) => (
            <div key={n.id} className="flex flex-col gap-1">
              <p className="text-muted-foreground">You wrote: &ldquo;{n.attempt.length > 160 ? `${n.attempt.slice(0, 159)}…` : n.attempt}&rdquo;</p>
              <p>{n.feedback}</p>
              {n.followUpQuestions.length > 0 && (
                <ul className="list-inside list-disc text-muted-foreground">
                  {n.followUpQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              )}
              {n.sourceLabel ? <p className="text-muted-foreground/80">{n.sourceLabel}</p> : null}
            </div>
          ))}
        </div>
      )}

      {result && result.outcome !== "evaluated" && (
        <p role="status" className="text-xs text-muted-foreground">
          {result.outcome === "failed" && result.problem && result.problem.failure !== "failed"
            ? result.problem.message
            : (OUTCOME_MESSAGE[result.outcome] ?? "Something went wrong.")}
          {result.outcome === "failed" && result.problem?.failure === "signed_out" ? (
            <>
              {" "}
              <SignInLink />
            </>
          ) : null}
          {result.outcome === "no_key" ? (
            <>
              {" "}
              <Link href="/settings" className="underline">
                Open settings
              </Link>
            </>
          ) : null}
        </p>
      )}
      {result && result.outcome === "evaluated" && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-xs">
          {result.grade ? (
            <div data-testid="ai-grade">
              <p className="text-sm font-semibold">AI&apos;s grade: {GRADE_WORDS[result.grade.mark]}</p>
              <p className="mt-1">{result.grade.why}</p>
              <p className="mt-1 text-muted-foreground">{GRADE_NOTE}</p>
            </div>
          ) : (
            <p data-testid="ai-no-grade" className="text-muted-foreground">
              {NO_GRADE}
            </p>
          )}
          <div>
            <span className="font-medium">Gap feedback</span>
            <p className="mt-1 text-muted-foreground">{result.gapFeedback}</p>
          </div>
          <div>
            <span className="font-medium">Follow-up questions</span>
            <ul className="mt-1 list-inside list-disc text-muted-foreground">
              {result.followUpQuestions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
