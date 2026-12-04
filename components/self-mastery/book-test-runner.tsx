"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { answerBookTest } from "@/app/(app)/library/[bookId]/test-actions";
import { ConfidenceStep, SAY_FIRST, type Confidence } from "./confidence-step";
import { revealCardAnswer } from "@/app/(app)/personal/self-mastery-session-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { TestQuestion } from "@/lib/self-mastery/book-test/store";

export const RATINGS = [
  [1, "Again"],
  [2, "Hard"],
  [3, "Good"],
  [4, "Easy"],
] as const;
export const KIND_WORDS: Record<TestQuestion["type"], string> = { free_recall: "Recall", cloze: "Fill the gap", why: "Why", application: "Scenario" };
export const NOT_SAVED = "Your answer may not be saved yet. Press your rating again: it is only ever counted once.";
export const NOT_SHOWN = "The answer couldn't be loaded. Try again.";
export const GONE = "This test can't go on: the book or this question isn't available any more.";

/**
 * One question at a time: answer from memory, then look, then rate. The answer text is fetched only after the person asks for it. Every rating is saved on
 * the server before the next question; pressing again after a failure, or in a second tab, never counts an answer twice. The browser never decides the result.
 */
export function BookTestRunner({ bookId, testId, total, answered, questions }: { bookId: string; testId: string; total: number; answered: number; questions: TestQuestion[] }) {
  const router = useRouter();
  const online = useOnline();
  const [index, setIndex] = useState(0);
  const [text, setText] = useState("");
  /** Said before the answer shows; saved with the rating. */
  const [sure, setSure] = useState<Confidence | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState<"showing" | "saving" | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const shownAt = useRef(0);
  const took = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const question = questions[index];

  useEffect(() => {
    shownAt.current = Date.now();
    // after moving on, a keyboard or screen reader starts at the new question
    if (index > 0) heading.current?.focus();
  }, [index]);

  const begin = (what: "showing" | "saving") => {
    setBusy(what);
    setWords(null);
    setProblem(null);
  };

  async function show() {
    if (!question || sure === null) return;
    begin("showing");
    took.current = Date.now() - shownAt.current;
    const out = await runSave(() => revealCardAnswer(question.cardId), { failedMessage: NOT_SHOWN, messages: { timeout: NOT_SHOWN, unreachable: NOT_SHOWN } });
    setBusy(null);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setAnswer(out.value);
  }

  async function rate(rating: number) {
    if (!question) return;
    begin("saving");
    const out = await runSave(() => answerBookTest(testId, question.cardId, rating, text, took.current, sure), { failedMessage: NOT_SAVED, messages: { timeout: NOT_SAVED, unreachable: NOT_SAVED } });
    if (!out.ok) {
      setBusy(null);
      return setProblem({ failure: out.failure, message: out.message });
    }
    if (out.value.status !== "saved") {
      setBusy(null);
      return setWords(out.value.status === "gone" ? GONE : NOT_SAVED);
    }
    // the last one: the server has decided, and the page shows what it decided
    if (out.value.finished || index + 1 >= questions.length) return router.refresh();
    setIndex(index + 1);
    setText("");
    setSure(null);
    setAnswer(null);
    setBusy(null);
  }

  if (!question) return <p className="text-sm text-muted-foreground">No question is left to answer. Reload the page.</p>;

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="test-runner">
      <p className="text-sm text-muted-foreground" data-testid="test-progress">
        Question {answered + index + 1} of {total}
      </p>
      <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4">
        <p className="text-xs font-medium text-muted-foreground">{KIND_WORDS[question.type]}</p>
        <h2 ref={heading} tabIndex={-1} className="text-base font-medium [overflow-wrap:anywhere]" data-testid="test-question">
          {question.prompt}
        </h2>
        <label className="flex flex-col gap-1 text-sm">
          Your answer, from memory (you can also just think it)
          <textarea
            value={text}
            maxLength={2000}
            rows={4}
            readOnly={answer !== null}
            onChange={(e) => setText(e.target.value)}
            className="w-full min-w-0 rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        {answer === null ? (
          <div className="flex flex-col items-start gap-2">
            <ConfidenceStep value={sure} onChange={setSure} disabled={busy !== null} buttonClassName="min-h-11" />
            {sure === null ? <p className="text-sm text-muted-foreground">{SAY_FIRST}</p> : null}
            <Button type="button" className="min-h-11" disabled={!online || busy !== null || sure === null} onClick={() => void show()}>
              {busy === "showing" ? "Loading…" : "Show the answer"}
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-muted-foreground">Answer</p>
              <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]" data-testid="test-answer">
                {answer}
              </p>
            </div>
            <p className="text-sm" id="rate-label">
              How did you do? Good and Easy count as right.
            </p>
            <div role="group" aria-labelledby="rate-label" className="grid grid-cols-4 gap-2">
              {RATINGS.map(([value, label]) => (
                <Button key={value} type="button" variant="outline" className="min-h-11" disabled={!online || busy !== null} onClick={() => void rate(value)}>
                  {label}
                </Button>
              ))}
            </div>
          </>
        )}
        {online ? null : <p className="text-sm text-muted-foreground">You are offline. Your saved answers stay; go on when you are connected.</p>}
        <p aria-live="polite" className="text-sm empty:hidden" data-testid="test-status">
          {busy === "saving" ? "Saving…" : words}
        </p>
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </div>
      <Link href={`/library/${bookId}`} className="inline-flex min-h-11 w-fit items-center text-sm underline underline-offset-4">
        Stop for now (the test waits for you)
      </Link>
    </div>
  );
}
