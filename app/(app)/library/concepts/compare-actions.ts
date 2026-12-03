"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { compareBooks, WORDS, type CompareResult } from "@/lib/self-mastery/compare/compare";

/** "Do these books agree?" (card F20). WHO comes from the session first; no person id is taken. */
export async function compareIdea(lessonIds: string[]): Promise<CompareResult> {
  const { supabase, userId } = await requireUser();
  const ids = z.array(z.string().uuid()).min(2).max(200).safeParse(lessonIds);
  if (!ids.success) return { status: "failed", message: WORDS.no_idea };
  const result = await compareBooks(supabase, userId, ids.data);
  if (result.status === "saved") revalidatePath("/library/concepts");
  return result;
}
