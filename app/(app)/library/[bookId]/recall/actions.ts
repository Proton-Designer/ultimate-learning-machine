"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { MARKS, MAX_WRITTEN_CHARS, type Mark } from "@/lib/self-mastery/recall/rules";
import { asWritten, saveRecall, setMark, setMarkIfUnmarked, type SaveOutcome } from "@/lib/self-mastery/recall/store";
import { suggestMarks, type SuggestResult } from "@/lib/self-mastery/recall/suggest";

/** Free recall of a book. WHO comes from the session first; no person id is taken. */

const Id = z.string().uuid();
// a bound on what is looked at at all: line ends may take two characters each before they are made one
const RAW_MAX = MAX_WRITTEN_CHARS * 4;

export async function finishRecall(bookId: string, recallId: string, written: string): Promise<{ status: SaveOutcome | "empty" | "too_long" | "failed" }> {
  const { supabase } = await requireUser();
  const book = Id.safeParse(bookId);
  const id = Id.safeParse(recallId);
  const text = z.string().safeParse(written);
  if (!book.success || !id.success || !text.success) return { status: "failed" };
  if (text.data.length > RAW_MAX) return { status: "too_long" };
  const kept = asWritten(text.data);
  if (!kept.trim()) return { status: "empty" };
  // refused, never cut: what is saved is exactly what was shown
  if (kept.length > MAX_WRITTEN_CHARS) return { status: "too_long" };
  try {
    const status = await saveRecall(supabase, book.data, id.data, kept);
    // only after something was saved: re-reading the page after a refusal would take the box, with the text and the reason, off the screen
    if (status === "saved" || status === "replaced" || status === "kept") revalidatePath("/library/[bookId]/recall", "page");
    return { status };
  } catch {
    return { status: "failed" };
  }
}

export async function markIdea(recallId: string, lessonId: string, mark: Mark | null): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  const recall = Id.safeParse(recallId);
  const lesson = Id.safeParse(lessonId);
  const group = z.enum(MARKS).nullable().safeParse(mark);
  if (!recall.success || !lesson.success || !group.success) return { ok: false };
  try {
    await setMark(supabase, userId, recall.data, lesson.data, group.data);
  } catch {
    return { ok: false };
  }
  revalidatePath("/library/[bookId]/recall", "page");
  return { ok: true };
}

/** "Accept": the suggested mark, unless the idea got a mark meanwhile; `mark` is what the idea has now. */
export async function acceptSuggestion(recallId: string, lessonId: string, mark: Mark): Promise<{ ok: true; mark: Mark } | { ok: false }> {
  const { supabase, userId } = await requireUser();
  const recall = Id.safeParse(recallId);
  const lesson = Id.safeParse(lessonId);
  const group = z.enum(MARKS).safeParse(mark);
  if (!recall.success || !lesson.success || !group.success) return { ok: false };
  let now: Mark;
  try {
    now = await setMarkIfUnmarked(supabase, userId, recall.data, lesson.data, group.data);
  } catch {
    return { ok: false };
  }
  revalidatePath("/library/[bookId]/recall", "page");
  return { ok: true, mark: now };
}

export async function suggestRecallMarks(bookId: string, recallId: string): Promise<SuggestResult> {
  const { supabase, userId } = await requireUser();
  const book = Id.safeParse(bookId);
  const id = Id.safeParse(recallId);
  if (!book.success || !id.success) return { status: "blocked", blocker: "no_recall" };
  return suggestMarks(supabase, userId, book.data, id.data);
}
