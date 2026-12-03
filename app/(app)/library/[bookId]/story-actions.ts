"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { makeStory, type StoryResult } from "@/lib/self-mastery/stories/story";
import { removeStory } from "@/lib/self-mastery/stories/store";

/** A lesson's story. WHO comes from the session first; no person id is taken. A story is made only from here, only on the person's own button press. */

const Lesson = z.string().uuid();
const refresh = () => {
  revalidatePath("/library/[bookId]", "page");
  revalidatePath("/library/stories");
};

export async function makeLessonStory(lessonId: string): Promise<StoryResult> {
  const { supabase, userId } = await requireUser();
  const id = Lesson.safeParse(lessonId);
  if (!id.success) return { status: "blocked", blocker: "no_lesson" };
  const result = await makeStory(supabase, userId, id.data);
  if (result.status === "made") refresh();
  return result;
}

export async function removeLessonStory(lessonId: string): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  const id = Lesson.safeParse(lessonId);
  if (!id.success) return { ok: false };
  try {
    await removeStory(supabase, userId, id.data);
  } catch {
    return { ok: false };
  }
  refresh();
  return { ok: true };
}
