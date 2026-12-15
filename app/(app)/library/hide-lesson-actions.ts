"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { setLessonHidden, type HideResult } from "@/lib/self-mastery/hide-lesson";

/**
 * "Not useful: hide this lesson" (feed, book page) and its Undo / Restore. WHO comes from the session; no person id is taken. Returns a status, never throws
 * for a bad id or a database error (requireUser's own signed-out error is the one runSave already reads as "signed out").
 */
async function setHidden(session: Awaited<ReturnType<typeof requireUser>>, lessonId: unknown, hidden: boolean): Promise<HideResult> {
  const { supabase, userId } = session;
  const id = z.string().uuid().safeParse(lessonId);
  if (!id.success) return { status: "gone" };
  const result = await setLessonHidden(supabase, userId, id.data, hidden);
  if (result.status === "hidden" || result.status === "shown") {
    try {
      revalidatePath(`/library/${result.bookId}`);
      revalidatePath("/library");
    } catch {
      // outside a request (tests) there is nothing to refresh
    }
  }
  return result;
}

export async function hideLesson(lessonId: string): Promise<HideResult> {
  return setHidden(await requireUser(), lessonId, true);
}

export async function unhideLesson(lessonId: string): Promise<HideResult> {
  return setHidden(await requireUser(), lessonId, false);
}
