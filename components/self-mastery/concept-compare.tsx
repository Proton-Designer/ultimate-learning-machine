"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { compareIdea } from "@/app/(app)/library/concepts/compare-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { MAX_LESSONS, STANCE_WORDS, type Stance } from "@/lib/self-mastery/compare/rules";

export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether the books were compared. Reload to see.";
export const FAILED_WORDS = "Whether your books agree couldn't be loaded just now. Reload to try again.";
export const NOT_SET_UP_WORDS = "Comparing books isn't set up on this server yet.";
export const askWords = (books: number, lessons: number) =>
  `Your own AI reads what ${books} books say here (${lessons} lessons: title, idea, why it works and the quote): 1 request with your own key, counted against your monthly spending limit.`;

/** What the concept map knows about comparing: the same for every idea on it. */
export type CompareState = { status: "failed" } | { status: "not_set_up" } | { status: "ok"; hasKey: boolean };

export interface SavedView {
  stance: Stance;
  comparedOn: string;
  /** One line per book. */
  books: { bookTitle: string; reason: string }[];
}

/** One shared idea's comparison: what the person's AI said, and the button that asks it. It never asks by itself. */
export function ConceptCompare({ name, lessonIds, books, saved, hasKey }: { name: string; lessonIds: string[]; books: number; saved: SavedView | null; hasKey: boolean }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function ask() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => compareIdea(lessonIds), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setWords(out.value.status === "saved" ? "Compared." : out.value.message);
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2 border-t border-border/60 pt-3 [overflow-wrap:anywhere]" data-testid="concept-compare">
      {saved ? (
        <>
          <p className="text-sm font-medium">{STANCE_WORDS[saved.stance]}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {saved.books.map((b) => (
              <li key={b.bookTitle + b.reason}>
                <span className="font-medium">{b.bookTitle}:</span> {b.reason}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Your AI&apos;s reading on {saved.comparedOn}. It can be wrong.</p>
        </>
      ) : null}
      {lessonIds.length > MAX_LESSONS ? (
        <p className="text-sm text-muted-foreground">
          This idea has {lessonIds.length} lessons; one request compares at most {MAX_LESSONS}.
        </p>
      ) : hasKey ? (
        <>
          <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy} onClick={() => void ask()}>
            {busy ? "Asking your AI…" : saved ? "Ask again" : "Do these books agree?"}
            <span className="sr-only">{` About “${name}”`}</span>
          </Button>
          <p className="text-xs text-muted-foreground">{askWords(books, lessonIds.length)}</p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Comparing needs your own AI key. You can add one in{" "}
          <Link href="/settings" className="underline underline-offset-4">
            Settings
          </Link>
          .
        </p>
      )}
      <p aria-live="polite" className="text-sm empty:hidden" data-testid="compare-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
