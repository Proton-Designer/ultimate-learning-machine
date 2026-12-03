"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { finishRecall } from "@/app/(app)/library/[bookId]/recall/actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { MAX_WRITTEN_CHARS } from "@/lib/self-mastery/recall/rules";

export const KEPT_WORDS = "What you type is kept on this device until you press Done.";
export const NOT_KEPT_WORDS = "This browser isn't keeping what you type: don't leave this page before you press Done.";
export const HIDDEN_WORDS = "The book's ideas stay hidden until you press Done.";
/** For every failure without a clear answer: it MAY have been saved, and the same id means a second press cannot save it twice. */
export const UNKNOWN_WORDS = "We couldn't tell whether it was saved. Your text is still here; pressing Done again saves it once.";
export const OUTCOME_WORDS = {
  kept: "This one was already saved and marked, so its text wasn't changed. Press Done again to save what is in the box as a new recall.",
  not_set_up: "Free recall isn't set up on this server yet. Your text is still here.",
  no_book: "This book isn't available any more. Your text is still here.",
  no_ideas: "This book has no ideas to compare with now. Your text is still here.",
  empty: "There is nothing to save yet.",
  too_long: "That is more than one recall holds, so it wasn't saved. Your text is still here; shorten it and press Done.",
  failed: UNKNOWN_WORDS,
} as const;

interface Draft {
  id: string;
  text: string;
}
export const draftKey = (userId: string, bookId: string) => `ulm.recall-draft.v1:${userId}:${bookId}`;

function readDraft(key: string): Draft | null {
  try {
    const found = JSON.parse(window.localStorage.getItem(key) ?? "null") as Partial<Draft> | null;
    return found && typeof found.id === "string" && typeof found.text === "string" ? { id: found.id, text: found.text } : null;
  } catch {
    return null;
  }
}
/** False when this browser would not keep it. */
function writeDraft(key: string, draft: Draft | null): boolean {
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** The box. Its text and the id it will be saved under live on this device until it is saved, so a reload loses nothing and Done saves it once. */
export function RecallWriter({ userId, bookId }: { userId: string; bookId: string }) {
  const online = useOnline();
  const router = useRouter();
  const key = draftKey(userId, bookId);
  /** null until the device has been looked at: typing before that could write over a kept text. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const [kept, setKept] = useState(true);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  useEffect(() => {
    // the device can only be read after the page is in the browser
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(readDraft(key) ?? { id: crypto.randomUUID(), text: "" });
  }, [key]);

  /** Characters over what one recall holds. The box takes them (a paste is never cut behind the person's back); Done waits. */
  const over = (draft?.text.length ?? 0) - MAX_WRITTEN_CHARS;

  const change = (text: string) => {
    const next = { id: draft!.id, text };
    setDraft(next);
    setKept(writeDraft(key, text ? next : null));
    setWords(null);
  };

  async function done() {
    if (!draft) return;
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => finishRecall(bookId, draft.id, draft.text), { failedMessage: OUTCOME_WORDS.failed, messages: { timeout: UNKNOWN_WORDS, unreachable: UNKNOWN_WORDS } });
    if (!out.ok) {
      setBusy(false);
      setProblem({ failure: out.failure, message: out.message });
      return;
    }
    const { status } = out.value;
    if (status === "saved" || status === "replaced") {
      writeDraft(key, null);
      router.push(`/library/${bookId}/recall?r=${draft.id}`);
      return;
    }
    setBusy(false);
    if (status === "kept") {
      const fresh = { id: crypto.randomUUID(), text: draft.text };
      setDraft(fresh);
      setKept(writeDraft(key, fresh));
    }
    setWords(OUTCOME_WORDS[status]);
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <label htmlFor="recall-box" className="text-sm font-medium">
        Everything you remember from this book
      </label>
      <textarea
        id="recall-box"
        className="min-h-60 w-full rounded-md border bg-background p-3 text-base"
        value={draft?.text ?? ""}
        disabled={draft === null || busy}
        onChange={(e) => change(e.target.value)}
      />
      <p className="text-xs text-muted-foreground" data-testid="recall-kept">
        {kept ? KEPT_WORDS : NOT_KEPT_WORDS} {HIDDEN_WORDS}
      </p>
      {over > -1000 ? (
        <p className={over > 0 ? "text-sm text-destructive" : "text-xs text-muted-foreground"} data-testid="recall-length">
          {over > 0 ? `${over} characters more than one recall holds (${MAX_WRITTEN_CHARS}). Shorten it before Done; nothing is cut off by itself.` : `${-over} characters left.`}
        </p>
      ) : null}
      <Button type="button" className="min-h-11" disabled={!online || busy || over > 0 || !draft?.text.trim()} onClick={() => void done()}>
        {busy ? "Saving…" : "Done: show the ideas"}
      </Button>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Keep writing; Done needs a connection.</p>}
      <p aria-live="polite" className="text-sm empty:hidden" data-testid="recall-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
