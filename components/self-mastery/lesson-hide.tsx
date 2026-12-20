"use client";

import { useState, useSyncExternalStore } from "react";
import { EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { runSave } from "@/lib/client/run-save";
import { hideLesson, unhideLesson } from "@/app/(app)/library/hide-lesson-actions";
import { DeleteHiddenLessonButton } from "./lesson-delete";

/** "Hide lesson" on the book page: the lesson and its cards leave the feed, reviews, weak spots, the concept map and the final test. History is kept. */
export const HIDDEN_WORDS = "Lesson hidden, with its cards.";
export const RESTORED_WORDS = "Lesson back, with its cards.";
export const HIDE_FAILED = "Couldn't hide that lesson. Try again.";
export const RESTORE_FAILED = "Couldn't bring that lesson back. Try again.";
export const TOAST_MS = 8_000;

type Toast = { lessonId: string; message: string; undo: boolean } | null;

// The toast lives outside the lesson's card: hiding refreshes the page and the card goes away, its toast (with Undo) must not go with it.
let current: Toast = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function setToast(next: Toast) {
  current = next;
  clearTimeout(timer);
  if (next) timer = setTimeout(() => setToast(null), TOAST_MS);
  for (const l of listeners) l();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const read = () => current;
const none = () => null;

/** The actions revalidate the book's page themselves (revalidatePath in a server action refreshes the page that called it): no router is needed here. */
function useHideActions() {
  const [busy, setBusy] = useState(false);
  const run = async (lessonId: string, hide: boolean) => {
    setBusy(true);
    const out = await runSave(() => (hide ? hideLesson(lessonId) : unhideLesson(lessonId)), { failedMessage: hide ? HIDE_FAILED : RESTORE_FAILED });
    setBusy(false);
    if (out.ok && (out.value.status === "hidden" || out.value.status === "shown")) {
      return setToast({ lessonId, message: hide ? HIDDEN_WORDS : RESTORED_WORDS, undo: hide });
    }
    if (out.ok && out.value.status === "gone") return setToast(null);
    setToast({ lessonId, message: out.ok ? (hide ? HIDE_FAILED : RESTORE_FAILED) : out.message, undo: false });
  };
  return { busy, run };
}

/** Under each lesson of the book page. */
export function HideLessonButton({ lessonId, title }: { lessonId: string; title: string }) {
  const { busy, run } = useHideActions();
  return (
    <Button type="button" variant="ghost" size="sm" className="min-h-11 text-muted-foreground" disabled={busy} onClick={() => void run(lessonId, true)} aria-label={`Hide lesson: ${title}`} data-testid="hide-lesson">
      <EyeOff className="size-4" aria-hidden />
      Hide lesson
    </Button>
  );
}

/** The book's hidden lessons, folded, each with Restore; and the toast of the page's hide / restore, with Undo. Always rendered on a ready book. */
export function HiddenLessons({ lessons }: { lessons: { id: string; title: string }[] }) {
  const { busy, run } = useHideActions();
  const toast = useSyncExternalStore(subscribe, read, none);
  return (
    <>
      {lessons.length > 0 ? (
        <details className="rounded-2xl border border-border/40 bg-card p-4" data-testid="hidden-lessons">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-foreground">Hidden lessons ({lessons.length})</summary>
          <p className="mt-1 text-xs text-muted-foreground">Hidden lessons and their cards are left out of the feed, reviews and the final test. Your review history is kept.</p>
          <ul className="mt-2 flex flex-col divide-y divide-border/40">
            {lessons.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-1">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{l.title}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <Button type="button" variant="outline" size="sm" className="min-h-11 shrink-0" disabled={busy} onClick={() => void run(l.id, false)} aria-label={`Restore: ${l.title}`}>
                    Restore
                  </Button>
                  <DeleteHiddenLessonButton lessonId={l.id} title={l.title} />
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4">
        <div role="status" aria-live="polite" className={cn("pointer-events-auto flex max-w-md items-center gap-3 rounded-full border border-border bg-card px-4 py-1.5 text-sm shadow-lg", toast ? "" : "sr-only")} data-testid="hide-toast">
          <span>{toast?.message ?? ""}</span>
          {toast?.undo ? (
            <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold text-primary" disabled={busy} onClick={() => void run(toast.lessonId, false)}>
              Undo
            </Button>
          ) : null}
        </div>
      </div>
    </>
  );
}
