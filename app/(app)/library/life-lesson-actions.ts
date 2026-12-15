"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { draftLifeLesson, saveLifeLesson } from "@/lib/self-mastery/life-lessons/make";
import type { DraftResult, SaveResult } from "@/lib/self-mastery/life-lessons/shape";

/**
 * "Lesson from my life". WHO comes from the session; no person id is taken. The AI is asked only from here, on the person's own press, and nothing is
 * written until "Add to my review". What the browser sends is checked again in make.ts.
 */
export async function makeLifeLessonDraft(story: unknown): Promise<DraftResult> {
  const { supabase, userId } = await requireUser();
  return draftLifeLesson(supabase, userId, story);
}

export async function addLifeLesson(story: unknown, draft: unknown): Promise<SaveResult> {
  const { supabase, userId } = await requireUser();
  const result = await saveLifeLesson(supabase, userId, story, draft);
  if (result.status === "saved") revalidatePath("/library");
  return result;
}
