"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { rankBookIdeas } from "@/app/(app)/library/[bookId]/ranking-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { RankingView } from "@/lib/self-mastery/ranking/for-book";
import { MAX_IDEAS, coreAllowed } from "@/lib/self-mastery/ranking/rules";

export const IN_LIST_ORDER = "The ideas are in list order.";
export const FAILED_WORDS = `This book's ranking couldn't be loaded just now. Reload to try again. ${IN_LIST_ORDER}`;
export const NOT_SET_UP_WORDS = `Ranking ideas isn't set up on this server yet. ${IN_LIST_ORDER}`;
export const NOT_RANKED_WORDS = "Not ranked yet: the ideas are in list order.";
export const CORE_FIRST_WORDS = "Showing core ideas first, then useful, then nice to know, then any not ranked; within each, in list order.";
export const LIST_WORDS = "Showing list order: the order ULM listed the ideas in, which is not their order in the book.";
export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether the book was ranked. Reload to see.";

export const askWords = (ideas: number) =>
  `Your own AI sorts the ${ideas === 1 ? "1 idea" : `${ideas} ideas`} into core, useful and nice to know, with a short reason: 1 request with your own key, counted against your monthly spending limit. It sends each idea's title, why it works and the idea. At most ${coreAllowed(ideas)} can be core (a fifth, rounded up); if it names more, the ones it lists last are marked useful.`;
export const loweredWords = (n: number) => `Your AI called ${n} more ${n === 1 ? "idea" : "ideas"} core than the limit allows: ${n === 1 ? "it is" : "they are"} marked useful instead.`;
export const unrankedWords = (n: number) => (n === 1 ? "1 idea was added after the ranking and isn't ranked." : `${n} ideas were added after the ranking and aren't ranked.`);

/** The book page's ranking: what is shown now, the choice of order, and the button that asks the person's own AI. It never asks by itself. */
/** `reordered`: the page shows another order just now (foundations first), so nothing is said about the order here. */
export function RankingPanel({ bookId, view, listOrder, reordered = false }: { bookId: string; view: RankingView; listOrder: boolean; reordered?: boolean }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function rank() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => rankBookIdeas(bookId), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setWords(out.value.status === "saved" ? `Ranked ${out.value.ideas === 1 ? "1 idea" : `${out.value.ideas} ideas`}.` : out.value.message);
  }

  const box = "flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4 [overflow-wrap:anywhere]";
  if (view.status !== "ok") {
    const unreadable = view.status === "failed" ? FAILED_WORDS : NOT_SET_UP_WORDS;
    return (
      <div className={box} data-testid="ranking">
        <p className="text-sm text-muted-foreground" role="status">
          {reordered ? unreadable.replace(` ${IN_LIST_ORDER}`, "") : unreadable}
        </p>
      </div>
    );
  }
  const ranked = view.rankedOn !== null;
  return (
    <div className={box} data-testid="ranking">
      <p className="text-sm font-medium">Core ideas</p>
      {ranked ? (
        <>
          <p className="text-sm">
            Ranked by your AI on {view.rankedOn}. It can be wrong.{view.lowered > 0 ? ` ${loweredWords(view.lowered)}` : ""}
            {view.unranked > 0 ? ` ${unrankedWords(view.unranked)}` : ""}
          </p>
          {reordered ? null : (
            <>
              <p className="text-xs text-muted-foreground">{listOrder ? LIST_WORDS : CORE_FIRST_WORDS}</p>
              <Link href={listOrder ? `/library/${bookId}` : `/library/${bookId}?order=list`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                {listOrder ? "Show core ideas first" : "Show list order"}
              </Link>
            </>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{reordered ? "Not ranked yet." : NOT_RANKED_WORDS}</p>
      )}
      {view.ideas > MAX_IDEAS ? (
        <p className="text-sm text-muted-foreground">
          This book has {view.ideas} ideas; one request ranks at most {MAX_IDEAS}, so it can&apos;t be ranked.
        </p>
      ) : view.hasKey ? (
        <>
          <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy} onClick={() => void rank()}>
            {busy ? "Asking your AI…" : ranked ? "Rank again" : "Rank this book's ideas"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {askWords(view.ideas)}
            {ranked ? " A new ranking replaces this one." : ""}
          </p>
          {online ? null : <p className="text-sm text-muted-foreground">You are offline. Ranking needs a connection.</p>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Ranking needs your own AI key. You can add one in{" "}
          <Link href="/settings" className="underline underline-offset-4">
            Settings
          </Link>
          .
        </p>
      )}
      <p aria-live="polite" className="text-sm empty:hidden" data-testid="ranking-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
