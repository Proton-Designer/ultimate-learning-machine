"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { lookForDisagreement } from "@/app/(app)/library/concepts/pair-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { MapPairs } from "@/lib/self-mastery/pairs/for-map";
import { PAIRS_PER_PRESS, VERDICT_WORDS } from "@/lib/self-mastery/pairs/rules";

export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether the pairs were looked at. Reload to see.";
export const FAILED_WORDS = "What your AI said about pairs of ideas couldn't be loaded just now. Reload to try again.";
export const NOT_SET_UP_WORDS = "Looking for disagreement isn't set up on this server yet.";
export const ASK_WORDS = `ULM picks up to ${PAIRS_PER_PRESS} pairs of ideas from different books that look closest in topic and aren't grouped (without AI). Your own AI then reads those pairs (book title, idea title, the idea, why it works and the quote): 1 request with your own key, counted against your monthly spending limit. Other pairs aren't looked at. Without an OpenAI or Google key, newly added ideas are matched by the words they share only, so ideas that say it in other words are missed.`;

/** The concept map's "agree or clash across books": the saved answers about pairs, and the button that asks. It never asks by itself. */
export function PairClash({ view }: { view: MapPairs }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function ask() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => lookForDisagreement(), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setWords(out.value.message);
  }

  return (
    <section className="flex min-w-0 flex-col items-start gap-3 rounded-2xl border border-border/60 bg-card p-4 [overflow-wrap:anywhere] sm:p-5" aria-label="Agree or clash across books" data-testid="pair-clash">
      <h2 className="text-lg font-semibold">Agree or clash across books</h2>
      {view.status !== "ok" ? (
        <p role="status" className="text-sm">
          {view.status === "failed" ? FAILED_WORDS : NOT_SET_UP_WORDS}
        </p>
      ) : (
        <>
          {view.hasKey ? (
            <>
              <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy} onClick={() => void ask()}>
                {busy ? "Asking your AI…" : "Look for disagreement"}
              </Button>
              <p className="text-xs text-muted-foreground">{ASK_WORDS}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Looking for disagreement needs your own AI key. You can add one in{" "}
              <Link href="/settings" className="underline underline-offset-4">
                Settings
              </Link>
              .
            </p>
          )}
          <p aria-live="polite" className="text-sm empty:hidden" data-testid="pair-result">
            {words}
          </p>
          {problem ? <SaveProblemNotice problem={problem} /> : null}
          {view.pairs.length > 0 ? (
            <>
              <ul className="flex w-full min-w-0 flex-col gap-3" aria-label="Pairs looked at">
                {view.pairs.map((p) => (
                  <li key={p.key} className="flex min-w-0 flex-col gap-1 border-t border-border/60 pt-3" data-testid="pair">
                    <p className="text-sm font-medium">{VERDICT_WORDS[p.verdict]}</p>
                    {p.sides.map((s) => (
                      <div key={s.lessonId} className="min-w-0 text-sm">
                        <Link href={`/library/${s.bookId}#lesson-${s.lessonId}`} className="inline-flex min-h-11 items-center underline underline-offset-4">
                          {s.title}
                        </Link>
                        <p>
                          <span className="font-medium">{s.bookTitle}:</span> {s.reason}
                        </p>
                      </div>
                    ))}
                    <p className="text-xs text-muted-foreground">Your AI&apos;s reading on {p.comparedOn}. It can be wrong.</p>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">Only the pairs listed here have an answer; other pairs weren&apos;t looked at, or their ideas have changed since.</p>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
