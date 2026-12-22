"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { foldNotes } from "@/lib/self-mastery/learning-notes/fold";
import { NOTES_MAX_CHARS, type FoldResult } from "@/lib/self-mastery/learning-notes/lines";
import { setWaiting } from "@/lib/self-mastery/learning-notes/store";
import { storable } from "@/lib/self-mastery/storable-text";

/**
 * One part of a person's notes into the lessons of their own finished book, on their press. WHO comes from the session. `rest`: what is still in the box
 * after this part, so that notes left waiting from an upload are kept up to date.
 */
export async function addNotesPart(bookId: string, part: string, rest: string): Promise<FoldResult> {
  const { supabase, userId } = await requireUser();
  const input = z.object({ bookId: z.string().uuid(), part: z.string().max(NOTES_MAX_CHARS), rest: z.string().max(NOTES_MAX_CHARS) }).safeParse({ bookId, part, rest });
  if (!input.success) return { status: "gone" };
  const result = await foldNotes(supabase, userId, input.data.bookId, input.data.part, "ready");
  if (result.status !== "done") return result;
  await setWaiting(supabase, userId, input.data.bookId, [storable(input.data.rest), ...result.left].filter(Boolean).join("\n").slice(0, NOTES_MAX_CHARS));
  revalidatePath("/library/[bookId]", "page");
  return result;
}

/** "Clear": the notes left waiting from the upload are not wanted any more. */
export async function clearWaitingNotes(bookId: string): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  if (!z.string().uuid().safeParse(bookId).success) return { ok: false };
  const ok = await setWaiting(supabase, userId, bookId, "");
  if (ok) revalidatePath("/library/[bookId]", "page");
  return { ok };
}
