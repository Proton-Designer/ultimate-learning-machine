import { MAX_WRITTEN_CHARS, type Mark } from "@/lib/self-mastery/recall/rules";
import { asWritten, loadRecall, loadRecallBook, saveRecall, setMark, setMarkIfUnmarked, type SaveOutcome } from "@/lib/self-mastery/recall/store";

import type { Client } from "./client";

// "Write what you remember": the web's own store, and the same checks its actions make (app/(app)/library/[bookId]/recall/actions.ts).

export { AI_MAX_IDEAS, MARKS, MAX_WRITTEN_CHARS, countMarks, type Counts, type Mark } from "@/lib/self-mastery/recall/rules";
export type { Idea, PastRecall, Recall, RecallBook } from "@/lib/self-mastery/recall/store";
export { loadRecall, loadRecallBook };

/** A new recall's id, made on the phone so that pressing Done twice saves once. Not a secret. */
export const newRecallId = (random: () => number = Math.random) =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const n = Math.floor(random() * 16);
    return (c === "x" ? n : (n % 4) + 8).toString(16);
  });

export type FinishStatus = SaveOutcome | "empty" | "too_long" | "failed";

export async function finishRecall(client: Client, bookId: string, recallId: string, written: string): Promise<FinishStatus> {
  const kept = asWritten(written);
  if (!kept.trim()) return "empty";
  // refused, never cut: what is saved is exactly what was shown
  if (kept.length > MAX_WRITTEN_CHARS) return "too_long";
  try {
    return await saveRecall(client, bookId, recallId, kept);
  } catch {
    return "failed";
  }
}

/** False when the mark was not saved: the screen then keeps showing what is saved. */
export async function markIdea(client: Client, userId: string, recallId: string, lessonId: string, mark: Mark | null): Promise<boolean> {
  try {
    await setMark(client, userId, recallId, lessonId, mark);
    return true;
  } catch {
    return false;
  }
}

/** "Accept" of an AI suggestion: it never writes over a mark saved meanwhile. The idea's mark now, or null when it couldn't be saved. */
export const acceptSuggestion = (client: Client, userId: string, recallId: string, lessonId: string, mark: Mark): Promise<Mark | null> =>
  setMarkIfUnmarked(client, userId, recallId, lessonId, mark).catch(() => null);
