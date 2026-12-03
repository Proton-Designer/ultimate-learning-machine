"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { findBookFoundations } from "@/app/(app)/library/[bookId]/foundations-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { FoundationsView } from "@/lib/self-mastery/foundations/for-book";
import { MAX_IDEAS, MAX_NEEDS } from "@/lib/self-mastery/foundations/rules";

export const FAILED_WORDS = "What builds on what couldn't be loaded just now. Reload to try again.";
export const NOT_SET_UP_WORDS = "Foundations order isn't set up on this server yet.";
export const NOT_FOUND_WORDS = "Nobody has looked yet at which ideas of this book build on which.";
export const ORDER_WORDS = "Showing foundations first: each idea comes after the ones it builds on.";
export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether it worked. Reload to see.";

export const askWords = (ideas: number) =>
  `Your own AI reads the ${ideas} ideas and says which ones build on which: 1 request with your own key, counted against your monthly spending limit. It sends each idea's title, why it works and the idea. At most ${MAX_NEEDS} links are kept for each idea, and a link that would make a circle is left out.`;
export const linksWords = (links: number) => (links === 0 ? "It found no idea that builds on another." : `${links} ${links === 1 ? "link" : "links"} between ideas.`);
export const droppedWords = (n: number) => `${n} ${n === 1 ? "link was" : "links were"} left out because ${n === 1 ? "it" : "they"} would have made a circle.`;
export const addedWords = (n: number) => (n === 1 ? "1 idea was added afterwards and wasn't looked at." : `${n} ideas were added afterwards and weren't looked at.`);

/** The book page's foundations: what was found, the choice of order, and the button that asks the person's own AI. It never asks by itself. */
export function FoundationsPanel({ bookId, view, foundationsOrder }: { bookId: string; view: FoundationsView; foundationsOrder: boolean }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function find() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => findBookFoundations(bookId), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setWords(out.value.status === "saved" ? `Done: ${linksWords(out.value.links)}` : out.value.message);
  }

  const box = "flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4 [overflow-wrap:anywhere]";
  if (view.status !== "ok") {
    return (
      <div className={box} data-testid="foundations">
        <p className="text-sm text-muted-foreground" role="status">
          {view.status === "failed" ? FAILED_WORDS : NOT_SET_UP_WORDS}
        </p>
      </div>
    );
  }
  const found = view.foundOn !== null;
  return (
    <div className={box} data-testid="foundations">
      <p className="text-sm font-medium">Foundations</p>
      {found ? (
        <>
          <p className="text-sm">
            Your AI looked on {view.foundOn}. It can be wrong. {linksWords(view.links)}
            {view.dropped > 0 ? ` ${droppedWords(view.dropped)}` : ""}
            {view.added > 0 ? ` ${addedWords(view.added)}` : ""}
          </p>
          {view.links > 0 ? (
            <>
              {foundationsOrder ? <p className="text-xs text-muted-foreground">{ORDER_WORDS}</p> : null}
              <Link href={foundationsOrder ? `/library/${bookId}` : `/library/${bookId}?order=foundations`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                {foundationsOrder ? "Back to the usual order" : "Show foundations first"}
              </Link>
            </>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{NOT_FOUND_WORDS}</p>
      )}
      {view.ideas < 2 ? (
        <p className="text-sm text-muted-foreground">This book needs at least 2 ideas for one to build on another.</p>
      ) : view.ideas > MAX_IDEAS ? (
        <p className="text-sm text-muted-foreground">
          This book has {view.ideas} ideas; one request looks at no more than {MAX_IDEAS}.
        </p>
      ) : view.hasKey ? (
        <>
          <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy} onClick={() => void find()}>
            {busy ? "Asking your AI…" : found ? "Look again" : "Find what builds on what"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {askWords(view.ideas)}
            {found ? " A new answer replaces this one." : ""}
          </p>
          {online ? null : <p className="text-sm text-muted-foreground">You are offline. This needs a connection.</p>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          This needs your own AI key. You can add one in{" "}
          <Link href="/settings" className="underline underline-offset-4">
            Settings
          </Link>
          .
        </p>
      )}
      <p aria-live="polite" className="text-sm empty:hidden" data-testid="foundations-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
