"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { KINDS, type Kind } from "@/lib/self-mastery/angles/kinds";
import { makeAngle, type AngleResult } from "@/lib/self-mastery/angles/make";
import { removeAngle } from "@/lib/self-mastery/angles/store";

/** "More on this idea". WHO comes from the session first; no person id is taken. Something is written only from here, on the person's own button press. */

const Lesson = z.string().uuid();
const Which = z.enum(KINDS);
const refresh = () => revalidatePath("/library/[bookId]", "page");

export async function makeLessonAngle(lessonId: string, kind: Kind): Promise<AngleResult> {
  const { supabase, userId } = await requireUser();
  const id = Lesson.safeParse(lessonId);
  const which = Which.safeParse(kind);
  if (!id.success || !which.success) return { status: "blocked", blocker: "no_lesson" };
  const result = await makeAngle(supabase, userId, id.data, which.data);
  if (result.status === "made") refresh();
  return result;
}

export async function removeLessonAngle(lessonId: string, kind: Kind): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  const id = Lesson.safeParse(lessonId);
  const which = Which.safeParse(kind);
  if (!id.success || !which.success) return { ok: false };
  try {
    await removeAngle(supabase, userId, id.data, which.data);
  } catch {
    return { ok: false };
  }
  refresh();
  return { ok: true };
}
