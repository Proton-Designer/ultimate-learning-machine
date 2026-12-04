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

export const NO_KEY_MIDWAY = "This needs your own AI key. You can add one in Settings.";
/** This many ideas in a row that failed, and adding all stops: each try may have been paid for. */
export const FAILS_TO_STOP = 2;
/** Adding all: what happened, in numbers. */
export interface AllResult {
  added: number;
  rejected: number;
  gone: number;
  failed: number;
  /** Not added, because it ended early. */
  left: number;
  why: string | null;
}
export function wordsForAll(r: AllResult): string {
  const ideas = (n: number) => `${n} ${n === 1 ? "idea" : "ideas"}`;
  return [
    `${ideas(r.added)} added.`,
    r.rejected > 0 ? `${ideas(r.rejected)} not supported by the quote, so off the list.` : "",
    r.gone > 0 ? `${ideas(r.gone)} no longer waiting.` : "",
    r.failed > 0 ? `${ideas(r.failed)} couldn't be added.` : "",
    r.left > 0 ? `${ideas(r.left)} not added yet.` : "",
    r.why ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

const NOTHING: MoreIdeas = { total: 0, ideas: [] };

export function MoreIdeasPanel({ more: loaded }: { more: MoreIdeas | "failed" }) {
  const failed = loaded === "failed";
  const more = loaded === "failed" ? NOTHING : loaded;
  const online = useOnline();
  const [done, setDone] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<AddResult | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [all, setAll] = useState<{ at: number; of: number; stopping: boolean } | null>(null);
  const [allSaid, setAllSaid] = useState<AllResult | null>(null);
  /** Read between two ideas: set by Stop, and by leaving the page. */
  const stop = useRef(false);
  useEffect(() => () => void (stop.current = true), []);
  // An added idea makes the page above longer: bring the answer back into view, for the answer itself and for the one fresh page that follows it.
  const answer = useRef<HTMLParagraphElement>(null);
  const follow = useRef(false);
  useEffect(() => {
    if (said || allSaid) answer.current?.scrollIntoView?.({ block: "center" });
  }, [said, allSaid]);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    answer.current?.scrollIntoView?.({ block: "center" });
  }, [loaded]);
  // While ideas are being added, and for their result, the panel stays: a list that can't be read must not take the count and Stop away.
  if (failed && !all && !allSaid)
    return (
      <p className="text-sm text-muted-foreground" role="status" data-testid="more-ideas-failed">
        {LOAD_FAILED}
      </p>
    );
  const waiting = more.ideas.filter((i) => !done.has(i.id));
  if (!failed && more.total === 0 && !said && !problem && !all && !allSaid) return null;
  // done ideas that the fresh list no longer has must not be taken off the number a second time
  const left = more.total - (more.ideas.length - waiting.length);

  const send = (id: string) => runSave(() => addMoreIdea(id), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });

  /** The ideas shown at the press, one after another, each as its own Add button would do it. */
  async function addAll(ids: string[]) {
    stop.current = false;
    setSaid(null);
    setProblem(null);
    setAllSaid(null);
    const r: AllResult = { added: 0, rejected: 0, gone: 0, failed: 0, left: 0, why: null };
    let settled = 0;
    let inARow = 0;
    for (const [i, id] of ids.entries()) {
      if (stop.current) {
        r.why = "Stopped.";
        break;
      }
      setAll({ at: i + 1, of: ids.length, stopping: false });
      setBusy(id);
      const out = await send(id);
      if (!out.ok) {
        setProblem({ failure: out.failure, message: out.message });
        r.why = "Stopped there.";
        settled++; // whether this one was added isn't known: the notice says so, and it is in none of these numbers
        break;
      }
      const result = out.value;
      if (result.status === "added" || result.status === "rejected" || result.status === "gone") {
        r[result.status]++;
        settled++;
        inARow = 0;
        if (result.status !== "gone") setDone((d) => new Set(d).add(id));
        continue;
      }
      if (result.status === "no_key" || result.status === "limit") {
        setSaid(result.status === "no_key" ? result : null);
        r.why = result.status === "no_key" ? NO_KEY_MIDWAY : wordsFor(result);
        break;
      }
      r.failed++;
      settled++;
      if (++inARow >= FAILS_TO_STOP) {
        r.why = wordsFor(result);
        break;
      }
    }
    r.left = ids.length - settled;
    setBusy(null);
    setAll(null);
    follow.current = r.added + r.rejected > 0;
    setAllSaid(r);
  }

  async function add(id: string) {
    setBusy(id);
    setSaid(null);
    setAllSaid(null);
    setProblem(null);
    const out = await send(id);
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    follow.current = out.value.status === "added" || out.value.status === "rejected";
    setSaid(out.value);
    if (out.value.status === "added" || out.value.status === "rejected") setDone((d) => new Set(d).add(id));
  }

  return (
    <details className="rounded-2xl border border-border bg-card p-5" data-testid="more-ideas">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-foreground">
        {failed ? "More ideas found in this book" : `${left} more ${left === 1 ? "idea" : "ideas"} found in this book`}
      </summary>
      <p className="mt-2 text-sm text-muted-foreground">
        The book started with a selection of its ideas. Adding one uses your own AI key, up to 2 requests: one checks it against its quote, one writes its questions. Some may repeat an idea the book already has.
        {left > waiting.length ? ` The first ${waiting.length} are shown.` : ""}
      </p>
      {failed ? <p className="mt-2 text-sm text-muted-foreground">{LOAD_FAILED}</p> : null}
      {online ? null : <p className="mt-2 text-sm text-muted-foreground">You&apos;re offline. Connect to the internet to add one.</p>}
      <p ref={answer} role="status" className={said || all || allSaid ? "mt-3 text-sm text-foreground" : "sr-only"} data-testid="more-ideas-message">
        {all ? `Adding ${all.at} of ${all.of}. ${all.stopping ? "Stopping after this idea." : "Leaving this page stops it after this idea."}` : allSaid ? wordsForAll(allSaid) : said ? wordsFor(said) : ""}
      </p>
      {said?.status === "no_key" ? (
        <Link href="/settings" className="inline-flex min-h-11 items-center text-sm underline">
          Open Settings
        </Link>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
      {all ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3 min-h-11"
          disabled={all.stopping}
          onClick={() => {
            stop.current = true;
            setAll({ ...all, stopping: true });
          }}
        >
          {all.stopping ? "Stopping..." : "Stop"}
        </Button>
      ) : waiting.length > 1 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => addAll(waiting.map((i) => i.id))} disabled={busy !== null || !online}>
            Add all {waiting.length} shown
          </Button>
          <span className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground" data-testid="more-ideas-all-cost">
            Up to {waiting.length * 2} requests with your own AI key, inside your monthly limit. They go one after another; you can stop.
          </span>
        </div>
      ) : null}
      <ul className="mt-3 flex flex-col gap-3">
        {waiting.map((idea) => (
          <li key={idea.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 basis-48 text-sm text-foreground [overflow-wrap:anywhere]">
              {idea.title}
              {idea.like ? <span className="block text-muted-foreground">Uses much the same words as “{idea.like}”.</span> : null}
            </span>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => add(idea.id)} disabled={busy !== null || !online} aria-label={`Add: ${idea.title}`}>
              {busy === idea.id ? "Adding..." : "Add"}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
