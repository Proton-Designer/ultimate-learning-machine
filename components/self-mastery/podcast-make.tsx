"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { makePodcastPart } from "@/app/(app)/library/[bookId]/podcast/actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { PodcastBlocker, PodcastResult } from "@/lib/self-mastery/podcast/make";

export const BLOCKER_WORDS: Record<PodcastBlocker, string> = {
  not_set_up: "Podcasts aren't set up on this server yet. Nothing was sent.",
  no_topic: "These lessons aren't available any more. Nothing was sent. Reload the page.",
  nothing_left: "Every lesson here is already in a part. Nothing was sent. Reload the page.",
  changed: "The next part here is no longer the one listed, perhaps because another tab made a part. Nothing was sent. Reload the page.",
  no_key: "Making a part needs your own AI key. You can add one in Settings. Nothing was sent.",
};
/** Said once above the list of chapters (podcast-view.tsx), not under every one. */
export const ONE_PRESS = "Each press of a Make button is one request with your own AI key, sending only the lessons listed above that button.";
export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether a part was made. Reload the page to see.";
export const resultWords = (r: PodcastResult): string | null => (r.status === "made" ? null : r.status === "blocked" ? BLOCKER_WORDS[r.blocker] : r.message);

/** What the next press makes, said before it is pressed: which lessons, one request, and how many presses the rest still takes. It never asks by itself. */
export function PodcastMake({ bookId, topicKey, topicTitle, number, lessons, partsLeft }: { bookId: string; topicKey: string; topicTitle: string; number: number; lessons: { id: string; title: string }[]; partsLeft: number }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function make() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => makePodcastPart(bookId, topicKey, lessons.map((l) => l.id)), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setWords(resultWords(out.value));
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="podcast-make">
      <p className="text-sm">The next part would talk through:</p>
      <ul className="list-disc pl-5 text-sm text-muted-foreground">
        {lessons.map((l) => (
          <li key={l.id}>{l.title}</li>
        ))}
      </ul>
      <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy} aria-label={`Make part ${number}: ${topicTitle}`} onClick={() => void make()}>
        {busy ? "Writing the conversation…" : `Make part ${number}`}
      </Button>
      {partsLeft > 1 ? <p className="text-xs text-muted-foreground">{`The ${partsLeft} parts still to make here take ${partsLeft} presses and ${partsLeft} requests.`}</p> : null}
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Making a part needs a connection.</p>}
      <p aria-live="polite" className="text-sm empty:hidden" data-testid="podcast-make-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
