"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { makeExample, type ExampleResult } from "@/lib/self-mastery/own-context/example";
import { removeExample } from "@/lib/self-mastery/own-context/store";

/**
 * A lesson's "Example from my world". WHO comes from the session first (a signed-out call throws before anything is read); no person id is taken.
 * An example is made only from here, only on the person's own button press.
 */

const Lesson = z.string().uuid();

export async function makeOwnExample(lessonId: string): Promise<ExampleResult> {
  const { supabase, userId } = await requireUser();
  const id = Lesson.safeParse(lessonId);
  if (!id.success) return { status: "blocked", blocker: "no_lesson" };
  const result = await makeExample(supabase, userId, id.data);
  if (result.status === "made") revalidatePath("/library/[bookId]", "page");
  return result;
}

export async function removeOwnExample(lessonId: string): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  const id = Lesson.safeParse(lessonId);
  if (!id.success) return { ok: false };
  try {
    await removeExample(supabase, userId, id.data);
  } catch {
    return { ok: false };
  }
  revalidatePath("/library/[bookId]", "page");
  return { ok: true };
}
