"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { cleanGoal } from "@/lib/self-mastery/goals/rule";
import { setGoal } from "@/lib/self-mastery/goals/store";

/** Sets (a text) or removes (an empty text) the goal one of the person's own books feeds. WHO comes from the session; no person id is taken. */
export async function saveBookGoal(bookId: string, text: string): Promise<{ ok: true; goal: string | null } | { ok: false }> {
  const { supabase, userId } = await requireUser();
  const book = z.string().uuid().safeParse(bookId);
  const raw = z.string().max(400).safeParse(text);
  if (!book.success || !raw.success) return { ok: false };
  const goal = raw.data.trim() === "" ? null : cleanGoal(raw.data);
  if (goal === null && raw.data.trim() !== "") return { ok: false };
  try {
    await setGoal(supabase, userId, book.data, goal);
  } catch {
    return { ok: false };
  }
  revalidatePath("/library/[bookId]", "page");
  revalidatePath("/review");
  return { ok: true, goal };
}
