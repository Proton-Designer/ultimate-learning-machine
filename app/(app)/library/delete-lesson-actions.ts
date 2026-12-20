"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { deleteCardForGood, deleteLessonForGood, type DeleteCardResult, type DeleteLessonResult } from "@/lib/self-mastery/delete-lesson";

/**
 * "Delete lesson" / "Delete card" (book page) and "Delete for good" (Hidden lessons). WHO comes from the session; no person id is taken.
 * Returns a status, never throws for a bad id or a database error (requireUser's own signed-out error is the one runSave reads as "signed out").
 */
function refresh(bookId: string) {
  try {
    revalidatePath(`/library/${bookId}`);
    revalidatePath("/library");
    revalidatePath("/review");
  } catch {
    // outside a request (tests) there is nothing to refresh
  }
}

export async function deleteLesson(lessonId: string): Promise<DeleteLessonResult> {
  const { supabase, userId } = await requireUser();
  const id = z.string().uuid().safeParse(lessonId);
  if (!id.success) return { status: "gone" };
  const result = await deleteLessonForGood(supabase, userId, id.data);
  if (result.status === "deleted") refresh(result.bookId);
  return result;
}

export async function deleteCard(cardId: string): Promise<DeleteCardResult> {
  const { supabase, userId } = await requireUser();
  const id = z.string().uuid().safeParse(cardId);
  if (!id.success) return { status: "gone" };
  const result = await deleteCardForGood(supabase, userId, id.data);
  if (result.status === "deleted") refresh(result.bookId);
  return result;
}
