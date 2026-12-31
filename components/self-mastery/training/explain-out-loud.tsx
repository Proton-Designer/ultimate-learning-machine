"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SignInLink } from "@/components/ui/save-problem";
import { revealCardAnswer } from "@/app/(app)/personal/self-mastery-session-actions";
import { runSave } from "@/lib/client/run-save";
import type { TodaysPractice } from "@/lib/self-mastery/training/shape";

/**
 * Say a practice out loud as if to a client, then check it against its points. Starts with the shakiest of today's. Nothing is recorded or graded: the words
 * are for the person's own ears. As in a review, the answer is only asked for once they say they are done.
 */
export function ExplainOutLoud({ practices }: { practices: TodaysPractice[] }) {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ words: string; signedOut: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const practice = practices[index % practices.length]!;

  async function check() {
    setBusy(true);
    setProblem(null);
    const got = await runSave(() => revealCardAnswer(practice.cardId), { failedMessage: "The points couldn't be loaded. Try again." });
    setBusy(false);
    if (got.ok) setAnswer(got.value);
    else setProblem({ words: got.message, signedOut: got.failure === "signed_out" });
  }

  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-3">
      <p className="text-sm">
        Explain <strong className="font-semibold">{practice.title}</strong> out loud, as if someone just asked you why it matters. Give an example.
      </p>
      {answer === null ? (
        <Button type="button" className="min-h-11" disabled={busy} onClick={() => void check()}>
          I said it. Show the points
        </Button>
      ) : (
        <div className="w-full rounded-lg border border-border/40 bg-background p-3" role="status">
          <p className="text-xs text-muted-foreground">Did you say all of this?</p>
          <p className="mt-1 text-sm whitespace-pre-line">{answer}</p>
        </div>
      )}
      {problem ? (
        <p className="text-sm" role="alert">
          {problem.words} {problem.signedOut ? <SignInLink /> : null}
        </p>
      ) : null}
      {practices.length > 1 ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={() => {
            setIndex((i) => i + 1);
            setAnswer(null);
            setProblem(null);
          }}
        >
          Another one
        </Button>
      ) : null}
    </div>
  );
}
