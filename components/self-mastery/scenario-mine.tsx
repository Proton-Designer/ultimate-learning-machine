"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { setScenarioInMyWork } from "@/app/(app)/library/[bookId]/scenario-mine-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { MineResult } from "@/lib/self-mastery/scenario-mine";

export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether the question was rewritten.";

export function wordsFor(result: MineResult): string {
  if (result.status === "rewritten") return "Rewritten. You'll see it when it comes up in review.";
  if (result.status === "answered") return "You've already answered this scenario question, so it keeps its words.";
  if (result.status === "paused") return "This idea's questions are paused, so its scenario question keeps its words. Nothing was sent.";
  if (result.status === "gone") return "This idea has no scenario question to rewrite any more. Reload the page.";
  if (result.status === "no_profile") return "There is nothing under About you in Settings, so nothing was sent.";
  if (result.status === "no_key") return "This needs your own AI key. You can add one in Settings. Nothing was sent.";
  return "message" in result ? result.message : "";
}

/** Shown on an idea whose scenario question was never answered, to a person who filled in About you. */
export function ScenarioMine({ lessonId, lessonTitle }: { lessonId: string; lessonTitle: string }) {
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<MineResult | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function press() {
    setBusy(true);
    setSaid(null);
    setProblem(null);
    const out = await runSave(() => setScenarioInMyWork(lessonId), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (out.ok) setSaid(out.value);
    else setProblem({ failure: out.failure, message: out.message });
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="scenario-mine">
      <p className="text-xs font-medium text-muted-foreground">Scenario question</p>
      <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal max-sm:h-auto" disabled={!online || busy} aria-label={`Set its scenario in my work: ${lessonTitle}`} onClick={() => void press()}>
        {busy ? "Asking your AI…" : "Set its scenario in my work"}
      </Button>
      <p className="text-xs text-muted-foreground">One request with your own AI key. It sends this lesson and what you wrote under About you, and replaces the scenario question you haven&apos;t answered yet.</p>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. This needs a connection.</p>}
      <p role="status" className={said ? "text-sm text-foreground [overflow-wrap:anywhere]" : "sr-only"} data-testid="scenario-mine-result">
        {said ? wordsFor(said) : ""}
        {said?.status === "no_key" ? (
          <Link href="/settings" className="ml-1 inline-flex min-h-11 items-center underline underline-offset-4">
            Open Settings
          </Link>
        ) : null}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
