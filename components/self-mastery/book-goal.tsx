"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { saveBookGoal } from "@/app/(app)/library/[bookId]/goal-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { GOAL_MAX } from "@/lib/self-mastery/goals/rule";

export const GOAL_ABOUT = "Name a side of yourself this book helps, like charisma. The points you earn with this book count there too, on the Review page.";
export const GOAL_FAILED = "The goals couldn't be loaded just now. Reload to try again.";
const NOT_SAVED = "Couldn't save the goal. Nothing was changed. Try again.";

/** The goal a book feeds (card F24). `goal` is null when it has none, "failed" when it couldn't be read. `known`: goals of the person's other books, offered as they are. */
export function BookGoal({ bookId, goal, known }: { bookId: string; goal: string | null | "failed"; known: string[] }) {
  const [saved, setSaved] = useState(goal === "failed" ? null : goal);
  const [text, setText] = useState(saved ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  if (goal === "failed") return <p className="text-sm text-muted-foreground">{GOAL_FAILED}</p>;

  async function save(next: string) {
    setBusy(true);
    setProblem(null);
    const out = await runSave(
      async () => {
        const r = await saveBookGoal(bookId, next);
        if (!r.ok) throw new Error("not saved");
        return r;
      },
      { failedMessage: NOT_SAVED, messages: { timeout: NOT_SAVED, unreachable: NOT_SAVED } },
    );
    setBusy(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    setSaved(out.value.goal);
    setText(out.value.goal ?? "");
  }

  return (
    <details className="min-w-0 rounded-2xl border border-border/40 bg-card p-4" data-testid="book-goal">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium [overflow-wrap:anywhere]">{saved ? `Goal: ${saved}` : "Goal for this book"}</summary>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save(text);
        }}
      >
        <p className="text-xs text-muted-foreground">{GOAL_ABOUT}</p>
        <label className="flex flex-col gap-1 text-sm">
          Goal
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={GOAL_MAX} list={`goals-${bookId}`} disabled={busy} className="h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-base" />
        </label>
        <datalist id={`goals-${bookId}`}>
          {known.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11" disabled={busy || text.trim() === "" || text.trim() === saved}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {saved ? (
            <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void save("")}>
              Remove the goal
            </Button>
          ) : null}
        </div>
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </form>
    </details>
  );
}
