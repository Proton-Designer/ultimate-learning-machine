"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { rankBook, WORDS, type RankResult } from "@/lib/self-mastery/ranking/rank";

/** Ranking a book's ideas (card F16). WHO comes from the session first; no person id is taken. */
export async function rankBookIdeas(bookId: string): Promise<RankResult> {
  const { supabase, userId } = await requireUser();
  const book = z.string().uuid().safeParse(bookId);
  if (!book.success) return { status: "failed", message: WORDS.no_book };
  const result = await rankBook(supabase, userId, book.data);
  if (result.status === "saved") {
    revalidatePath("/library/[bookId]", "page");
    revalidatePath("/library/concepts");
    revalidatePath("/feed");
  }
  return result;
}
