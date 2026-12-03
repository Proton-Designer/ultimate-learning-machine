"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { findFoundations, WORDS, type FindResult } from "@/lib/self-mastery/foundations/find";

/** Finding what builds on what in a book (card F20). WHO comes from the session first; no person id is taken. */
export async function findBookFoundations(bookId: string): Promise<FindResult> {
  const { supabase, userId } = await requireUser();
  const book = z.string().uuid().safeParse(bookId);
  if (!book.success) return { status: "failed", message: WORDS.no_book };
  const result = await findFoundations(supabase, userId, book.data);
  if (result.status === "saved") {
    revalidatePath("/library/[bookId]", "page");
    revalidatePath("/feed");
  }
  return result;
}
