"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { askMyLibrary } from "@/app/(app)/library/ask/actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { PASSAGE_CHARS, QUESTION_MAX, TURNS_SENT, type AskResult, type Found } from "@/lib/self-mastery/ask/rules";

type Answered = Extract<AskResult, { status: "answered" }> & { question: string };

export const COST_WORDS = `Each question is one request to your AI with your own key, plus one small one to search by meaning if you have a key that can. It sends your question, up to ${TURNS_SENT} earlier turns and up to 8 passages of your books (the first ${PASSAGE_CHARS} characters of each).`;
export const KEPT_WORDS = "Nothing here is stored: leave the page and the conversation is gone.";
export const AI_NOTE = "Written by your AI from these passages. It can misread them: open a passage to check.";
export const NONE_WORDS = "No passage of your books matched, so nothing was sent to your AI to answer.";
export const NO_ANSWER = "ULM didn't answer in time, so there is no answer to show. Your question is still here.";
export const BLOCKER_WORDS = {
  no_key: "Asking needs your own AI key. You can add one in Settings. Nothing was sent.",
  no_question: `Write a question of 3 to ${QUESTION_MAX} characters. Nothing was sent.`,
};
export const FOUND_WORDS: Record<Found, string> = {
  meaning: "Passages found by meaning.",
  words: "Passages found by the words of your question.",
  both: "Passages found by meaning and by the words of your question.",
};

function AnswerBlock({ turn, index }: { turn: Answered; index: number }) {
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4 [overflow-wrap:anywhere]" data-testid="ask-turn">
      <p className="text-sm font-semibold">{turn.question}</p>
      {turn.claims.map((claim, i) => (
        <p key={i} className="text-sm" data-testid="ask-claim">
          {claim.text}{" "}
          {claim.from.map((n) => (
            <a key={n} href={`#ask-${index}-${n}`} className="inline-block min-w-6 px-1 py-1 text-xs underline underline-offset-4" aria-label={`Passage ${n}`}>
              [{n}]
            </a>
          ))}
        </p>
      ))}
      {turn.leftOut > 0 ? <p className="text-xs text-muted-foreground">{turn.leftOut === 1 ? "1 statement named no passage and is left out." : `${turn.leftOut} statements named no passage and are left out.`}</p> : null}
      <p className="text-xs text-muted-foreground">
        {FOUND_WORDS[turn.found]} {AI_NOTE}
      </p>
      <ol className="flex flex-col gap-1">
        {turn.sources
          .filter((s) => turn.claims.some((c) => c.from.includes(s.n)))
          .map((s) => (
            <li key={s.n} id={`ask-${index}-${s.n}`} className="flex min-w-0 flex-col border-t border-border/40 pt-2">
              <Link href={s.href} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                [{s.n}] {s.bookTitle}, {s.place}
                {s.inReader ? "" : " (opens the book's page)"}
              </Link>
              <p className="line-clamp-3 text-xs text-muted-foreground">{s.text}</p>
            </li>
          ))}
      </ol>
    </li>
  );
}

export function AskLibrary() {
  const online = useOnline();
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Answered[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ words: string; settings: boolean } | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const asked = question.trim();
  const over = asked.length - QUESTION_MAX;

  async function ask() {
    setBusy(true);
    setSaid(null);
    setProblem(null);
    const earlier = turns.slice(-TURNS_SENT).map((t) => ({ question: t.question, answer: t.claims.map((c) => c.text).join(" ") }));
    const out = await runSave(() => askMyLibrary(asked, earlier), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    const r = out.value;
    if (r.status === "answered") {
      setTurns((all) => [...all, { ...r, question: asked }]);
      setQuestion("");
    } else if (r.status === "none") setSaid({ words: NONE_WORDS, settings: false });
    else if (r.status === "blocked") setSaid({ words: BLOCKER_WORDS[r.blocker], settings: r.blocker === "no_key" });
    else setSaid({ words: r.message, settings: false });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-sm text-muted-foreground">Answers come only from passages of your own books, with the passage after each statement.</p>
      <ol className="flex min-w-0 flex-col gap-3 empty:hidden">
        {turns.map((turn, i) => (
          <AnswerBlock key={i} turn={turn} index={i} />
        ))}
      </ol>
      <form
        className="flex min-w-0 flex-col items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (online && !busy && asked && over <= 0) void ask();
        }}
      >
        <label htmlFor="ask-question" className="text-sm font-medium">
          {turns.length ? "Ask a follow-up" : "Your question"}
        </label>
        <textarea id="ask-question" rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} disabled={busy} className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base" />
        {over > 0 ? <p className="text-sm text-destructive">{over} characters more than can be asked ({QUESTION_MAX}). Shorten it.</p> : null}
        <Button type="submit" className="min-h-11" disabled={!online || busy || !asked || over > 0}>
          {busy ? "Looking and asking…" : "Ask"}
        </Button>
        {turns.length ? (
          <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setTurns([])}>
            Start over
          </Button>
        ) : null}
      </form>
      <p aria-live="polite" className="text-sm [overflow-wrap:anywhere] empty:hidden" data-testid="ask-said">
        {said?.words}
      </p>
      {said?.settings ? (
        <Link href="/settings" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
          Open settings
        </Link>
      ) : null}
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Asking needs a connection.</p>}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
      <p className="text-xs text-muted-foreground">
        {COST_WORDS} {KEPT_WORDS}
      </p>
    </div>
  );
}
