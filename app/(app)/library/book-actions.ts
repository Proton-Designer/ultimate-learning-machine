"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { deleteBookCore, renameBookCore } from "@/lib/self-mastery/book-admin";

function refreshLibrary() {
  revalidatePath("/library");
  revalidatePath("/review");
}

export async function renameBook(bookId: string, edits: { title: string; author?: string | null }) {
  const { supabase, userId } = await requireUser();
  const result = await renameBookCore(supabase, userId, bookId, edits);
  if (result.ok) refreshLibrary();
  return result;
}

export async function deleteBook(bookId: string) {
  const { supabase, userId } = await requireUser();
  const result = await deleteBookCore(supabase, userId, bookId);
  if (result.ok) refreshLibrary();
  return result;
}
