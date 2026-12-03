"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { startBookTest, type StartResult } from "@/app/(app)/library/[bookId]/test-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";

export const START_WORDS: Record<Exclude<StartResult["status"], "started">, string> = {
  wait: "It's too soon to try again. Reload the page to see from when.",
  not_ready: "Not enough ideas are learned any more. Reload the page to see what is missing.",
  mastered: "This book is already mastered. Reload the page to see.",
  gone: "This book isn't available any more.",
  failed: "The test couldn't be started. Try again.",
};
export const START_NO_ANSWER = "ULM didn't answer in time. Press Start again: a test that did start is continued, not doubled.";

export function StartTestButton({ bookId }: { bookId: string }) {
  const router = useRouter();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function start() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => startBookTest(bookId), { failedMessage: START_WORDS.failed, messages: { timeout: START_NO_ANSWER, unreachable: START_NO_ANSWER } });
    if (out.ok && out.value.status === "started") return router.push(`/library/${bookId}/test`);
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else if (out.value.status !== "started") setWords(START_WORDS[out.value.status]);
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" className="min-h-11" disabled={!online || busy} onClick={() => void start()}>
        {busy ? "Starting…" : "Start the final test"}
      </Button>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. The test needs a connection.</p>}
      <p aria-live="polite" className="text-sm empty:hidden" data-testid="start-test-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
