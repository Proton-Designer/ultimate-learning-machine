"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SignInLink } from "@/components/ui/save-problem";
import { askBothAuthors, type AskBothResult } from "@/app/(app)/library/concepts/two-authors/actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { BookAnswer } from "@/lib/self-mastery/two-authors/ask";
import type { FinishedBook } from "@/lib/self-mastery/two-authors/books";
import { asAsked, MAX_PROBLEM_CHARS, NOT_KEPT_WORDS, OPINION_WORDS, SENT_WORDS } from "@/lib/self-mastery/two-authors/rules";

export const NO_ANSWER = "No answer came back. Your problem is still here. The request may still count toward your monthly limit.";
export const SIGNED_OUT = "You were signed out. Your problem is still here.";
export const STATUS_WORDS = {
  empty: "Write the problem first. Nothing was sent.",
  too_long: `A problem holds ${MAX_PROBLEM_CHARS} characters. Nothing was sent.`,
  same_book: "Pick two different books. Nothing was sent.",
  no_book: "One of these books isn't available any more. Nothing was sent. Reload the page.",
  no_key: "This needs your own AI key. You can add one in Settings. Nothing was sent.",
} as const;

type Answered = Extract<AskBothResult, { status: "answered" }>;

function Answer({ part }: { part: BookAnswer }) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/60 bg-card p-4" aria-label={part.title} data-testid="two-answer">
      <h3 className="text-base font-semibold">{part.title}</h3>
      <p className="whitespace-pre-wrap text-sm">{part.answer}</p>
      {part.ideas.length === 0 ? (
        <p className="text-xs text-muted-foreground">It named none of the ideas that were sent, so there is nothing to check this against.</p>
      ) : (
        <div className="flex min-w-0 flex-col">
          <p className="text-xs font-medium text-muted-foreground">Ideas it says it used</p>
          <ul className="flex min-w-0 flex-col">
            {part.ideas.map((i) => (
              <li key={i.lessonId} className="min-w-0">
                <Link href={`/library/${part.bookId}#lesson-${i.lessonId}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                  {i.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{part.sent < part.total ? `${part.sent} of this book's ${part.total} ideas were sent.` : `All ${part.total} of this book's ideas were sent.`}</p>
    </section>
  );
}

const field = "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base";

export function TwoAuthorsForm({ books, noKey }: { books: FinishedBook[]; noKey: boolean }) {
  const online = useOnline();
  const [a, setA] = useState(books[0]!.bookId);
  const [b, setB] = useState(books[1]!.bookId);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [result, setResult] = useState<{ answered: Answered; asked: string } | null>(null);
  /** Set at once on a press, before anything is drawn again: two quick presses are one request. */
  const asking = useRef(false);
  const answer = useRef<HTMLDivElement>(null);
  // the answer lands below the form and the button: bring it into view
  useEffect(() => {
    if (!result) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    answer.current?.scrollIntoView?.({ block: "start", behavior: still ? "auto" : "smooth" });
  }, [result]);
  const length = asAsked(problem).length;
  const over = length - MAX_PROBLEM_CHARS;

  async function ask() {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    setWords(null);
    setSignedOut(false);
    setResult(null);
    const asked = asAsked(problem);
    const out = await runSave(() => askBothAuthors(a, b, problem), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER, signedOut: SIGNED_OUT } });
    asking.current = false;
    setBusy(false);
    if (!out.ok) {
      setWords(out.message);
      setSignedOut(out.failure === "signed_out");
      return;
    }
    const r = out.value;
    if (r.status === "answered") setResult({ answered: r, asked });
    else if (r.status === "blocked") setWords(STATUS_WORDS[r.blocker]);
    else if (r.status === "limit" || r.status === "failed") setWords(r.message);
    else setWords(STATUS_WORDS[r.status]);
  }

  const picker = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} className={field} value={value} disabled={busy} onChange={(e) => set(e.target.value)}>
        {books.map((book) => (
          <option key={book.bookId} value={book.bookId}>
            {book.author ? `${book.title} (${book.author})` : book.title}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {picker("book-a", "First book", a, setA)}
      {picker("book-b", "Second book", b, setB)}
      {a === b ? <p className="text-sm">Pick two different books.</p> : null}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor="problem" className="text-sm font-medium">
          Your problem
        </label>
        <textarea id="problem" className="min-h-32 w-full rounded-md border border-input bg-background p-3 text-base" value={problem} disabled={busy} onChange={(e) => setProblem(e.target.value)} />
        <p className={over > 0 ? "text-sm text-destructive" : "text-xs text-muted-foreground"} data-testid="two-length">
          {over > 0 ? `${over} characters more than a problem holds (${MAX_PROBLEM_CHARS}). Shorten it; nothing is cut off by itself.` : `${-over} characters left.`}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {SENT_WORDS} {NOT_KEPT_WORDS}
      </p>
      <Button type="button" className="min-h-11 self-start" disabled={!online || busy || noKey || a === b || length === 0 || over > 0} onClick={() => void ask()}>
        {busy ? "Asking your AI…" : "Ask both (1 AI request)"}
      </Button>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Asking needs a connection.</p>}
      <p role="status" className="text-sm empty:hidden" data-testid="two-status">
        {busy ? "This can take up to a minute." : words}
      </p>
      {signedOut ? (
        <p className="text-sm">
          <SignInLink />
        </p>
      ) : null}
      {result ? (
        <div ref={answer} className="flex min-w-0 scroll-mt-20 flex-col gap-3" data-testid="two-result">
          <h2 className="text-lg font-semibold">Answer</h2>
          <p className="text-sm text-muted-foreground">{OPINION_WORDS}</p>
          <p className="whitespace-pre-wrap text-sm">
            <span className="font-medium">To: </span>
            {result.asked}
          </p>
          <Answer part={result.answered.a} />
          <Answer part={result.answered.b} />
          <p className="text-sm">
            <span className="font-medium">Where they agree or differ: </span>
            {result.answered.compare}
          </p>
        </div>
      ) : null}
    </div>
  );
}
