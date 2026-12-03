"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { addMoreIdea } from "@/app/(app)/library/[bookId]/more-ideas-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { AddResult } from "@/lib/self-mastery/more-ideas/add";
import type { MoreIdeas } from "@/lib/self-mastery/more-ideas/list";

export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether the idea was added. Reload the page to see.";
export const LOAD_FAILED = "The ideas this book didn't start with couldn't be loaded just now. Reload to try again.";

export function wordsFor(result: AddResult): string {
  if (result.status === "added") return "Added. It's in this book's list now, and its questions come up in review.";
  if (result.status === "rejected") return "Not added: your AI found that the quote from the book doesn't support this idea. It's off the list.";
  if (result.status === "gone") return "This idea isn't waiting any more. Reload the page to see the list.";
  if (result.status === "no_key") return "This needs your own AI key. You can add one in Settings. Nothing was sent.";
  return "message" in result ? result.message : "";
}

export function MoreIdeasPanel({ more }: { more: MoreIdeas | "failed" }) {
  const online = useOnline();
  const [done, setDone] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<AddResult | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  // An added idea makes the page above longer: bring the answer back into view, for the answer itself and for the one fresh page that follows it.
  const answer = useRef<HTMLParagraphElement>(null);
  const follow = useRef(false);
  useEffect(() => {
    if (said) answer.current?.scrollIntoView?.({ block: "center" });
  }, [said]);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    answer.current?.scrollIntoView?.({ block: "center" });
  }, [more]);
  if (more === "failed")
    return (
      <p className="text-sm text-muted-foreground" role="status" data-testid="more-ideas-failed">
        {LOAD_FAILED}
      </p>
    );
  const waiting = more.ideas.filter((i) => !done.has(i.id));
  if (more.total === 0 && !said && !problem) return null;
  // done ideas that the fresh list no longer has must not be taken off the number a second time
  const left = more.total - (more.ideas.length - waiting.length);

  async function add(id: string) {
    setBusy(id);
    setSaid(null);
    setProblem(null);
    const out = await runSave(() => addMoreIdea(id), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    follow.current = out.value.status === "added" || out.value.status === "rejected";
    setSaid(out.value);
    if (out.value.status === "added" || out.value.status === "rejected") setDone((d) => new Set(d).add(id));
  }

  return (
    <details className="rounded-2xl border border-border bg-card p-5" data-testid="more-ideas">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-foreground">
        {left} more {left === 1 ? "idea" : "ideas"} found in this book
      </summary>
      <p className="mt-2 text-sm text-muted-foreground">
        The book started with a selection of its ideas. Adding one uses your own AI key, up to 2 requests: one checks it against its quote, one writes its questions. Some may repeat an idea the book already has.
        {left > waiting.length ? ` The first ${waiting.length} are shown.` : ""}
      </p>
      {online ? null : <p className="mt-2 text-sm text-muted-foreground">You&apos;re offline. Connect to the internet to add one.</p>}
      <p ref={answer} role="status" className={said ? "mt-3 text-sm text-foreground" : "sr-only"} data-testid="more-ideas-message">
        {said ? wordsFor(said) : ""}
      </p>
      {said?.status === "no_key" ? (
        <Link href="/settings" className="inline-flex min-h-11 items-center text-sm underline">
          Open Settings
        </Link>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
      <ul className="mt-3 flex flex-col gap-3">
        {waiting.map((idea) => (
          <li key={idea.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 basis-48 text-sm text-foreground [overflow-wrap:anywhere]">{idea.title}</span>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => add(idea.id)} disabled={busy !== null || !online} aria-label={`Add: ${idea.title}`}>
              {busy === idea.id ? "Adding..." : "Add"}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
