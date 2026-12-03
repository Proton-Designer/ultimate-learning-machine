"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { markIdea, suggestRecallMarks } from "@/app/(app)/library/[bookId]/recall/actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { AI_MAX_IDEAS, countMarks, MARKS, type Mark } from "@/lib/self-mastery/recall/rules";
import type { Idea, Recall } from "@/lib/self-mastery/recall/store";
import type { SuggestResult } from "@/lib/self-mastery/recall/suggest";
import { summary } from "./recall-summary";

export const MARK_WORDS: Record<Mark, string> = { remembered: "Remembered", partly: "Partly", missed: "Missed" };
export const MARK_FAILED = "We couldn't tell whether that mark was saved. Press it again, or reload the page to see.";
export const AI_WORDS = "Sends what you wrote and this recall's ideas to your own AI. Its answer is only a suggestion until you accept it; suggestions are lost if you leave the page.";
export const AI_NO_ANSWER = "No suggestion came back. Nothing was marked.";
export const BLOCKER_WORDS = {
  no_recall: "This recall isn't available any more. Nothing was sent. Reload the page.",
  no_key: "A suggestion needs your own AI key. You can add one in Settings. Nothing was sent.",
} as const;

const GROUPS: { key: Mark | null; title: string }[] = [
  { key: null, title: "Not marked yet" },
  { key: "remembered", title: "Remembered" },
  { key: "partly", title: "Partly" },
  { key: "missed", title: "Missed" },
];

/** One saved recall beside the book's ideas. The person marks each; a mark shows only once it is saved. */
export function RecallCompare({ recall, hasKey }: { recall: Recall; hasKey: boolean }) {
  const online = useOnline();
  const [marks, setMarks] = useState<Record<string, Mark | null>>(() => Object.fromEntries(recall.ideas.map((i) => [i.lessonId, i.mark])));
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, Mark>>({});
  const [asking, setAsking] = useState(false);
  /** While the suggestions are being accepted one by one no other mark can be pressed: the loop must not write over the person's own choice. */
  const [accepting, setAccepting] = useState(false);
  const [aiWords, setAiWords] = useState<string | null>(null);
  /** A mark moves the idea to another group: the pressed button keeps the keyboard. */
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    document.getElementById(refocus.current)?.focus();
    refocus.current = null;
  }, [marks]);

  async function save(lessonId: string, mark: Mark | null, focus: string | null): Promise<boolean> {
    setSaving((s) => new Set(s).add(lessonId));
    setProblem(null);
    const out = await runSave(
      async () => {
        const r = await markIdea(recall.id, lessonId, mark);
        if (!r.ok) throw new Error("not saved");
        return r;
      },
      { failedMessage: MARK_FAILED, messages: { timeout: MARK_FAILED, unreachable: MARK_FAILED } },
    );
    setSaving((s) => new Set([...s].filter((x) => x !== lessonId)));
    if (!out.ok) {
      setProblem({ failure: out.failure, message: out.message });
      return false;
    }
    refocus.current = focus;
    setMarks((m) => ({ ...m, [lessonId]: mark }));
    setSuggestions((s) => Object.fromEntries(Object.entries(s).filter(([id]) => id !== lessonId)));
    return true;
  }

  async function ask() {
    setAsking(true);
    setAiWords(null);
    const out = await runSave(() => suggestRecallMarks(recall.bookId, recall.id), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: AI_NO_ANSWER, messages: { timeout: AI_NO_ANSWER, unreachable: AI_NO_ANSWER } });
    setAsking(false);
    if (!out.ok) {
      setAiWords(out.message);
      return;
    }
    const r: SuggestResult = out.value;
    if (r.status === "suggested") {
      setSuggestions(r.suggestions);
      const n = Object.keys(r.suggestions).length;
      setAiWords(`Your AI suggested a group for ${n} of ${r.asked} ideas. Nothing is marked until you accept.`);
    } else setAiWords(r.status === "blocked" ? BLOCKER_WORDS[r.blocker] : r.message);
  }

  const open = recall.ideas.filter((i) => marks[i.lessonId] === null && suggestions[i.lessonId]);
  async function acceptAll() {
    setAccepting(true);
    for (const i of open) if (!(await save(i.lessonId, suggestions[i.lessonId]!, null))) break;
    setAccepting(false);
  }

  const idea = (i: Idea) => {
    const mark = marks[i.lessonId] ?? null;
    const suggested = suggestions[i.lessonId];
    const busy = accepting || saving.has(i.lessonId);
    return (
      <li key={i.lessonId} className="flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="recall-idea">
        <h3 className="text-base font-semibold">{i.title}</h3>
        {i.claim ? <p className="text-sm text-muted-foreground">{i.claim}</p> : null}
        <div role="group" aria-label={`Your mark for ${i.title}`} className="flex flex-wrap gap-2">
          {MARKS.map((m) => (
            <Button key={m} id={`mark-${i.lessonId}-${m}`} type="button" variant={mark === m ? "default" : "outline"} className="min-h-11" aria-pressed={mark === m} disabled={!online || busy} onClick={() => void save(i.lessonId, mark === m ? null : m, `mark-${i.lessonId}-${m}`)}>
              {MARK_WORDS[m]}
            </Button>
          ))}
        </div>
        {suggested && suggested !== mark ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="recall-suggestion">
            <span>AI suggests: {MARK_WORDS[suggested]}</span>
            <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy} aria-label={`Accept ${MARK_WORDS[suggested]} for ${i.title}`} onClick={() => void save(i.lessonId, suggested, `mark-${i.lessonId}-${suggested}`)}>
              Accept
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-4 text-sm">
          <Link href={`/library/${recall.bookId}#lesson-${i.lessonId}`} className="inline-flex min-h-11 items-center underline underline-offset-4" aria-label={`Open the lesson: ${i.title}`}>
            Open the lesson
          </Link>
          {mark === "missed" ? (
            <Link href="/review" className="inline-flex min-h-11 items-center underline underline-offset-4">
              Go to review
            </Link>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <details className="rounded-2xl border border-border/40 bg-card p-4">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">What you wrote</summary>
        <p className="whitespace-pre-wrap text-sm" data-testid="recall-written">
          {recall.written}
        </p>
      </details>
      <p className="text-sm font-medium" aria-live="polite" data-testid="recall-counts">
        {summary(countMarks(recall.ideas.map((i) => marks[i.lessonId] ?? null)))}
      </p>
      <p className="text-sm text-muted-foreground">Read each idea and say how much of it you wrote. You are the judge; press a mark again to take it off.</p>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Marking needs a connection.</p>}
      {hasKey ? (
        <div className="flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/60 bg-card p-4">
          <Button type="button" variant="outline" className="min-h-11" disabled={!online || asking} onClick={() => void ask()}>
            {asking ? "Asking your AI…" : "Let AI suggest the groups (1 request)"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {AI_WORDS}
            {recall.ideas.length > AI_MAX_IDEAS ? ` It looks at the first ${AI_MAX_IDEAS} of the ${recall.ideas.length} ideas.` : ""}
          </p>
          {open.length > 0 ? (
            <Button type="button" className="min-h-11" disabled={!online || accepting || saving.size > 0} onClick={() => void acceptAll()}>
              Accept {open.length} for ideas not marked yet
            </Button>
          ) : null}
          <p aria-live="polite" className="text-sm empty:hidden" data-testid="recall-ai">
            {aiWords}
          </p>
        </div>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
      {GROUPS.map((g) => {
        const own = recall.ideas.filter((i) => (marks[i.lessonId] ?? null) === g.key);
        if (g.key === null && own.length === 0) return null;
        return (
          <section key={g.title} aria-label={g.title} className="flex min-w-0 flex-col gap-3">
            <h2 className="text-lg font-semibold">
              {g.title} ({own.length})
            </h2>
            {own.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : <ul className="flex min-w-0 flex-col gap-3">{own.map(idea)}</ul>}
          </section>
        );
      })}
    </div>
  );
}
