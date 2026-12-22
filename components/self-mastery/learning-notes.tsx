"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { SayIt } from "@/components/shared/say-it";
import { addNotesPart, clearWaitingNotes } from "@/app/(app)/library/[bookId]/learning-notes-actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { NOTES_MAX_CHARS, partsOf, type FoldResult, type NoteLesson } from "@/lib/self-mastery/learning-notes/lines";

export const NOTES_NO_ANSWER = "ULM didn't answer in time, so we can't tell whether this part of your notes was added. Reload the page to see.";
export const NOTES_NO_KEY = "This needs your own AI key. You can add one in Settings. Nothing was sent, and your notes are still here.";
export const LEFT_WORDS = "The lines still in the box are in no lesson: your AI found no point to learn in them, or they couldn't be saved. Reword them and try again, or clear them.";

interface Done {
  added: NoteLesson[];
  joined: NoteLesson[];
  already: NoteLesson[];
}
const NONE: Done = { added: [], joined: [], already: [] };
const merge = (a: NoteLesson[], b: NoteLesson[]) => [...a, ...b.filter((l) => !a.some((o) => o.id === l.id))];
const lessons = (n: number) => `${n} ${n === 1 ? "lesson" : "lessons"}`;

function Group({ title, items }: { title: string; items: NoteLesson[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <ul className="flex flex-col">
        {items.map((l) => (
          <li key={l.id}>
            <a href={`#lesson-${l.id}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 [overflow-wrap:anywhere]">
              {l.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Add what you want to remember" on a finished book: typed, pasted or spoken notes become lessons, or join the lessons that already cover them. Long
 * notes go part by part; a part that is in leaves the box, so stopping or a problem never loses the rest. `waiting`: notes from adding the book that
 * aren't in a lesson yet.
 */
export function LearningNotes({ bookId, waiting }: { bookId: string; waiting: string }) {
  const online = useOnline();
  const [text, setText] = useState(waiting);
  /** Decided once: when the last waiting line is in, the page comes back without any, and the panel must not close over its result. */
  const [startOpen] = useState(waiting !== "");
  const [progress, setProgress] = useState<{ at: number; of: number; stopping: boolean } | null>(null);
  const [clearing, setClearing] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [left, setLeft] = useState(false);
  const [said, setSaid] = useState<FoldResult | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const stop = useRef(false);
  useEffect(() => () => void (stop.current = true), []);
  const parts = partsOf(text).length;
  const busy = progress !== null || clearing;

  async function add() {
    const all = partsOf(text).map((p) => p.join("\n"));
    if (all.length === 0) return;
    stop.current = false;
    setDone(null);
    setLeft(false);
    setSaid(null);
    setProblem(null);
    let total = NONE;
    let leftover: string[] = [];
    for (const [i, part] of all.entries()) {
      if (stop.current) break;
      setProgress({ at: i + 1, of: all.length, stopping: false });
      const rest = [...all.slice(i + 1), ...leftover].join("\n");
      const out = await runSave(() => addNotesPart(bookId, part, rest), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NOTES_NO_ANSWER, messages: { timeout: NOTES_NO_ANSWER, unreachable: NOTES_NO_ANSWER } });
      if (!out.ok) {
        setProblem({ failure: out.failure, message: out.message });
        break;
      }
      const r = out.value;
      if (r.status !== "done") {
        setSaid(r);
        break;
      }
      leftover = [...leftover, ...r.left];
      total = { added: merge(total.added, r.added), joined: merge(total.joined, r.joined), already: merge(total.already, r.already) };
      setDone(total);
      setLeft(leftover.length > 0);
      setText([...all.slice(i + 1), ...leftover].join("\n"));
    }
    setProgress(null);
  }

  async function clear() {
    setClearing(true);
    setProblem(null);
    const out = await runSave(() => clearWaitingNotes(bookId), { failedMessage: "Your notes couldn't be cleared just now. Try again." });
    setClearing(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setProblem({ failure: "failed", message: "Your notes couldn't be cleared just now. Try again." });
    setText("");
    setLeft(false);
  }

  return (
    <details open={startOpen || undefined} className="group min-w-0 rounded-2xl border border-border/40 bg-card" data-testid="learning-notes">
      <summary className="min-h-11 cursor-pointer p-4 [overflow-wrap:anywhere] focus-visible:outline-2">
        <span className="text-sm font-medium text-foreground">Add what you want to remember</span>
        <span className="block text-xs text-muted-foreground group-open:hidden">Type, paste or say your notes. They become lessons here, or join the ones that fit.</span>
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">
        {waiting ? <p className="text-sm text-foreground">These notes from when you added the book aren&apos;t in a lesson yet.</p> : null}
        <label htmlFor={`notes-${bookId}`} className="text-sm">
          Your notes
        </label>
        <textarea
          id={`notes-${bookId}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={NOTES_MAX_CHARS}
          rows={6}
          disabled={busy}
          placeholder={"One point per line works best, but any notes will do."}
          className="min-h-32 w-full rounded-2xl border border-input bg-transparent p-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <SayIt value={text} onChange={setText} stop={busy} max={NOTES_MAX_CHARS} testId="notes-say-it" />
        <p className="text-xs text-muted-foreground">
          A point no lesson covers becomes a new lesson with three cards. One a lesson only partly covers is added to it with one card; the cards you&apos;ve studied don&apos;t change. Uses your own AI key
          {parts > 0 ? `: ${parts} ${parts === 1 ? "request" : "requests"}, plus a short check for each new lesson that quotes the book.` : "."}
        </p>
        {online ? null : <p className="text-sm text-muted-foreground">You&apos;re offline. Connect to the internet to add your notes.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={busy || !online || parts === 0} onClick={() => void add()}>
            {progress ? "Adding…" : "Add to lessons"}
          </Button>
          {progress && progress.of > 1 ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={progress.stopping}
              onClick={() => {
                stop.current = true;
                setProgress({ ...progress, stopping: true });
              }}
            >
              {progress.stopping ? "Stopping…" : "Stop"}
            </Button>
          ) : null}
          {!progress && text !== "" && (waiting !== "" || left) ? (
            <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void clear()}>
              {clearing ? "Clearing…" : "Clear these notes"}
            </Button>
          ) : null}
        </div>
        <div role="status" className="flex flex-col gap-2 empty:hidden" data-testid="notes-result">
          {progress ? <p className="text-sm">{progress.of > 1 ? `Part ${progress.at} of ${progress.of}. Stay on this page; what isn't added yet stays in the box.` : "Reading your notes against this book's lessons…"}</p> : null}
          {done ? (
            <>
              <Group title={`${lessons(done.added.length)} added, first among this book's new cards`} items={done.added} />
              <Group title={`Added to ${lessons(done.joined.length)} you had`} items={done.joined} />
              <Group title="Already covered, nothing changed" items={done.already} />
            </>
          ) : null}
          {left && !progress ? <p className="text-sm">{LEFT_WORDS}</p> : null}
          {said ? <p className="text-sm">{said.status === "no_key" ? NOTES_NO_KEY : said.status === "gone" ? "This book isn't ready for notes. Reload the page." : "message" in said ? said.message : ""}</p> : null}
        </div>
        {said?.status === "no_key" ? (
          <Link href="/settings" className="inline-flex min-h-11 items-center text-sm underline">
            Open Settings
          </Link>
        ) : null}
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </div>
    </details>
  );
}
