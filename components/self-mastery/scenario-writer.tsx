"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { COULD_NOT_READ } from "@/lib/ai/not-sent";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { runSave, SLOW_SAVE_TIMEOUT_MS, type SaveProblem } from "@/lib/client/run-save";
import { writeScenarioQuestions } from "@/app/(app)/library/scenario-actions";

/** Mirrors lib/self-mastery/scenarios.ts MAX_PER_RUN (a test holds them equal); that module is server code. */
export const PER_PRESS = 5;

const ideas = (n: number) => `${n} ${n === 1 ? "idea" : "ideas"}`;
const questions = (n: number) => `${n} ${n === 1 ? "scenario question" : "scenario questions"}`;

type Result = Awaited<ReturnType<typeof writeScenarioQuestions>>;

/** Whether the person has written anything under About you: it then goes with each request (lib/self-mastery/scenarios.ts). */
export type AboutSent = "sent" | "none" | "unknown";
export const ABOUT_SENT_WORDS: Record<Exclude<AboutSent, "none">, string> = {
  sent: "What you wrote under About you is sent with each request, so the situation can be set in your own work.",
  unknown: "If you have written anything under About you, it is sent with each request too.",
};

export function describeRun(run: Result): string {
  if (run.status === "error") return "That didn't work. Nothing is lost; try again.";
  if (run.status === "nothing") return "Every idea in this book that can have a scenario question has one.";
  const done = run.written > 0 ? `Wrote ${questions(run.written)}. ` : "";
  if (run.stopped === "no_key") return `${done}Writing needs your own AI key. Add one in Settings, then try again.`;
  if (run.stopped === "limit") return `${done}Stopped: this would go over your monthly AI spending limit.`;
  if (run.stopped === "not_sent") return `${done}Stopped: ${COULD_NOT_READ}, so a request wasn't sent to your AI. Try again.`;
  if (run.stopped === "unavailable") return `${done}Your AI provider didn't answer. Try again later.`;
  if (run.stopped === "save_failed") return `${done}A question couldn't be saved. Try again.`;
  const bad = run.rejected > 0 ? `${run.rejected === 1 ? "One answer" : `${run.rejected} answers`} from the AI didn't pass the checks and ${run.rejected === 1 ? "was" : "were"} not saved. ` : "";
  const rest = run.left > 0 ? `${ideas(run.left)} still without one.` : "Each appears in review after you do well on that idea's recall and why questions.";
  return `${done}${bad}${rest}`.trim();
}

export function ScenarioWriter({ bookId, missing, about = "none" }: { bookId: string; missing: number; about?: AboutSent }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  if (missing === 0 && !message && !problem) return null;
  const requests = Math.min(missing, PER_PRESS);

  const answered = (run: Result) => {
    setProblem(null);
    setNoKey(run.status === "ran" && run.stopped === "no_key");
    setMessage(describeRun(run));
  };

  const write = () => {
    setNoKey(false);
    setProblem(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setMessage("You're offline. Connect to the internet, then try again.");
      return;
    }
    setMessage(null);
    start(async () => {
      // asking the AI takes long: the long limit. Pressing again is safe, only ideas that still have no question are written.
      const outcome = await runSave(() => writeScenarioQuestions(bookId), {
        timeoutMs: SLOW_SAVE_TIMEOUT_MS,
        failedMessage: "Couldn't write them. Try again.",
        messages: {
          timeout: "ULM didn't answer in time. Some questions may have been written: reload the page to see, then try again.",
          unreachable: "ULM can't be reached right now. Some questions may not have been written. Try again in a moment.",
        },
        onLate: (late) => {
          if (late.ok) answered(late.value);
        },
      });
      if (outcome.ok) answered(outcome.value);
      else setProblem(outcome);
    });
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="scenario-writer-title" data-testid="scenario-writer">
      <h2 id="scenario-writer-title" className="text-sm font-medium text-foreground">
        Scenario questions
      </h2>
      {missing > 0 ? (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            {ideas(missing)} in this book {missing === 1 ? "has" : "have"} no scenario question (&quot;this happens at work: which idea applies?&quot;). Writing uses your own AI key: up to{" "}
            {requests} AI {requests === 1 ? "request" : "requests"} now, counted against your monthly spending limit.
            {about === "none" ? "" : ` ${ABOUT_SENT_WORDS[about]}`}
          </p>
          <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={write} disabled={pending} data-testid="scenario-writer-button">
            {pending ? "Writing..." : "Write scenario questions"}
          </Button>
        </>
      ) : null}
      <p role="status" className={message ? "mt-3 text-sm text-foreground" : "sr-only"} data-testid="scenario-writer-message">
        {message}
        {noKey ? (
          <>
            {" "}
            <Link href="/settings" className="inline-flex min-h-11 items-center underline underline-offset-4">
              Open Settings
            </Link>
          </>
        ) : null}
      </p>
      {problem ? (
        <p className="mt-3">
          <SaveProblemNotice problem={problem} className="text-sm" />
        </p>
      ) : null}
    </section>
  );
}
