"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { makeOwnExample, removeOwnExample } from "@/app/(app)/library/[bookId]/example-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import type { ExampleBlocker, ExampleResult } from "@/lib/self-mastery/own-context/example";

export const BLOCKER_WORDS: Record<ExampleBlocker, string> = {
  not_set_up: "Examples from your world aren't set up on this server yet. Nothing was sent.",
  no_profile: "There is nothing under About you in Settings, so nothing was sent.",
  no_lesson: "This lesson isn't available any more. Nothing was sent.",
  no_key: "Making an example needs your own AI key. You can add one in Settings. Nothing was sent.",
};
export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether an example was made. Reload the page to see.";
export const resultWords = (r: ExampleResult): string | null => (r.status === "made" ? null : r.status === "blocked" ? BLOCKER_WORDS[r.blocker] : r.message);

const subscribe = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

// part of the sentence it sits in: an inline link wraps with the words; its padding gives a finger room without moving any line
const aboutLink = (
  <Link href="/settings#about-you" className="py-3.5 underline underline-offset-4">
    About you, in Settings
  </Link>
);

/** A lesson's "From your world": the saved example, or the button that asks the person's own AI for one. It never asks by itself. */
export function OwnExample({ lessonId, lessonTitle, initial, hasProfile, onShown }: { lessonId: string; lessonTitle: string; initial: string | null; hasProfile: boolean; onShown?: (example: string | null) => void }) {
  const online = useOnline();
  const [example, setExample] = useState(initial);
  /** The example now on screen changed: the lesson's reading time counts it. */
  const show = (next: string | null) => {
    setExample(next);
    onShown?.(next);
  };
  const [busy, setBusy] = useState<"making" | "removing" | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  const begin = (what: "making" | "removing") => {
    setBusy(what);
    setWords(null);
    setProblem(null);
  };

  async function make() {
    begin("making");
    const out = await runSave(() => makeOwnExample(lessonId), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(null);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else if (out.value.status === "made") show(out.value.example);
    else setWords(resultWords(out.value));
  }

  async function remove() {
    begin("removing");
    const out = await runSave(async () => {
      const r = await removeOwnExample(lessonId);
      if (!r.ok) throw new Error("not removed");
      return r;
    }, { failedMessage: "Couldn't remove it. Try again." });
    setBusy(null);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else show(null);
  }

  const makeButton = (label: string, name: string) => (
    <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy !== null} aria-label={`${name}: ${lessonTitle}`} onClick={() => void make()}>
      {busy === "making" ? "Asking your AI…" : label}
    </Button>
  );

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="own-example">
      <p className="text-xs font-medium text-muted-foreground">From your world</p>
      {example ? (
        <>
          <p className="whitespace-pre-line text-sm text-foreground [overflow-wrap:anywhere]" data-testid="own-example-text">
            {example}
          </p>
          <p className="text-xs text-muted-foreground">Made by your AI from this lesson and what you wrote under About you. It can be wrong.</p>
          <div className="flex flex-wrap gap-2">
            {hasProfile ? makeButton("Make again", "Make the example again") : null}
            <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} aria-label={`Remove the example: ${lessonTitle}`} onClick={() => void remove()}>
              {busy === "removing" ? "Removing…" : "Remove"}
            </Button>
          </div>
        </>
      ) : hasProfile ? (
        <>
          {makeButton("Example from my world", "Example from my world")}
          <p className="text-xs text-muted-foreground">One request with your own AI key. It sends this lesson and what you wrote under About you.</p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Your own AI can give an example from your work, if you say a little about it under {aboutLink}.</p>
      )}
      {online || (!example && !hasProfile) ? null : <p className="text-sm text-muted-foreground">You are offline. Making an example needs a connection.</p>}
      <p aria-live="polite" className="text-sm [overflow-wrap:anywhere] empty:hidden" data-testid="own-example-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
