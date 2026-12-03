import "server-only";
import { requireUser } from "@/lib/supabase/auth";

/** The ideas found in a book that were not chosen when it was processed (a book starts with 6 to 60, by its length). Saved, not studied, no cards. */
export const SHOWN = 50;
export interface MoreIdeas {
  total: number;
  ideas: { id: string; title: string }[];
}

export async function loadMoreIdeas(bookId: string): Promise<MoreIdeas | "failed"> {
  const { supabase, userId } = await requireUser();
  const { data, count, error } = await supabase
    .from("lessons")
    .select("id, title", { count: "exact" })
    .eq("user_id", userId)
    .eq("book_id", bookId)
    .eq("status", "archived")
    .order("page_ref", { ascending: true, nullsFirst: false })
    .order("id", { ascending: true })
    .range(0, SHOWN - 1);
  if (error) return "failed";
  return { total: count ?? (data ?? []).length, ideas: data ?? [] };
}
