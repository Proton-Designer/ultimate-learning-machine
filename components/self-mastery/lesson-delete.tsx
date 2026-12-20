"use client";

import { useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SignInLink } from "@/components/ui/save-problem";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { runSave } from "@/lib/client/run-save";
import { deleteCard, deleteLesson } from "@/app/(app)/library/delete-lesson-actions";
import type { LessonCardState } from "@/lib/self-mastery/types";

/** "Delete lesson", "Delete card" and "Delete for good": a real delete, never one click. Hide (lesson-hide.tsx) stays the undoable choice. */
export const DELETE_FAILED = "That didn't go through. Check your connection and try again.";
export const DELETE_TIMEOUT = "ULM didn't answer in time. It may not have been deleted. Check the page, then try again.";

export function lessonDeleteWords(cardCount: number | null): string {
  const cards = cardCount === null ? "its flashcards" : cardCount === 1 ? "its 1 flashcard" : `its ${cardCount} flashcards`;
  return `This removes the lesson, ${cards} and their review history for good. It can't be undone. To take it out of your studies but keep it, use Hide lesson.`;
}
export const CARD_DELETE_WORDS = "This removes the card and its review history for good. It can't be undone.";

/** What the confirmation deletes: a lesson (with its cards) or one card. */
type Target = { kind: "lesson" | "card"; id: string };

/** A trash button that opens a confirmation; "Delete" deletes `target`. A "gone" answer (already deleted elsewhere) closes it like a delete. */
function ConfirmDelete({ trigger, title, words, target, testId }: { trigger: ReactNode; title: string; words: string; target: Target; testId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);

  function onOpenChange(next: boolean) {
    if (busy) return;
    if (next) {
      setError(null);
      setSignedOut(false);
    }
    setOpen(next);
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    setSignedOut(false);
    try {
      const out = await runSave(() => (target.kind === "card" ? deleteCard(target.id) : deleteLesson(target.id)), { failedMessage: DELETE_FAILED, messages: { timeout: DELETE_TIMEOUT, signedOut: "You were signed out, so nothing was deleted." } });
      if (!out.ok) {
        setError(out.message);
        setSignedOut(out.failure === "signed_out");
        return;
      }
      if (out.value.status === "failed") {
        setError(DELETE_FAILED);
        return;
      }
      // the action revalidates the book page itself (revalidatePath in a server action refreshes the page that called it)
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription>{words}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
            {signedOut ? (
              <>
                {" "}
                <SignInLink />
              </>
            ) : null}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy} autoFocus>
            Keep it
          </Button>
          <Button type="button" variant="destructive" onClick={() => void confirm()} disabled={busy} data-testid={`confirm-${testId}`}>
            {busy ? "Deleting…" : "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Next to "Hide lesson" on the book page. */
export function DeleteLessonButton({ lessonId, title, cardCount }: { lessonId: string; title: string; cardCount: number }) {
  return (
    <ConfirmDelete
      testId="delete-lesson"
      title={`Delete “${title}”?`}
      words={lessonDeleteWords(cardCount)}
      target={{ kind: "lesson", id: lessonId }}
      trigger={
        <Button type="button" variant="ghost" size="sm" className="min-h-11 text-muted-foreground hover:text-destructive" aria-label={`Delete lesson: ${title}`} data-testid="delete-lesson">
          <Trash2 className="size-4" aria-hidden />
          Delete
        </Button>
      }
    />
  );
}

/** In Hidden lessons, next to Restore. */
export function DeleteHiddenLessonButton({ lessonId, title }: { lessonId: string; title: string }) {
  return (
    <ConfirmDelete
      testId="delete-hidden-lesson"
      title={`Delete “${title}” for good?`}
      words={lessonDeleteWords(null)}
      target={{ kind: "lesson", id: lessonId }}
      trigger={
        <Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Delete for good: ${title}`} data-testid="delete-hidden-lesson">
          <Trash2 className="size-4" aria-hidden />
          Delete for good
        </Button>
      }
    />
  );
}

const PROMPT_TYPE_WORDS: Record<LessonCardState["promptType"], string> = {
  free_recall: "Recall",
  application: "Apply it",
  cloze: "Fill the gap",
  why: "Why",
};

/** "Manage cards" under a lesson's card pills: each card's question, with Delete. Folded until opened. */
export function ManageCards({ cards }: { cards: LessonCardState[] }) {
  if (cards.length === 0) return null;
  return (
    <details className="text-sm" data-testid="manage-cards">
      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-muted-foreground">Manage cards ({cards.length})</summary>
      <ul className="mt-1 flex flex-col divide-y divide-border/40">
        {cards.map((c, i) => {
          const label = c.prompt?.trim() || `Card ${i + 1} (${PROMPT_TYPE_WORDS[c.promptType] ?? c.promptType})`;
          return (
            <li key={c.cardId} className="flex items-center justify-between gap-3 py-1">
              <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                <span className="mr-1.5 text-xs text-muted-foreground">{PROMPT_TYPE_WORDS[c.promptType] ?? c.promptType}</span>
                {c.prompt?.trim() || `Card ${i + 1}`}
              </span>
              <ConfirmDelete
                testId="delete-card"
                title="Delete this card?"
                words={`“${label}”. ${CARD_DELETE_WORDS}`}
                target={{ kind: "card", id: c.cardId }}
                trigger={
                  <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Delete card: ${label}`} data-testid="delete-card">
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                }
              />
            </li>
          );
        })}
      </ul>
    </details>
  );
}
