"use server";

import { requireUser } from "@/lib/supabase/auth";
import { searchLibrary, type SearchLibraryResult } from "@/lib/self-mastery/semantic-search";

export type { SearchLibraryResult, SearchHit } from "@/lib/self-mastery/semantic-search";

/** Thin wrapper over searchLibrary (lib/self-mastery/semantic-search.ts). A failure is an honest message, never a crash. */
export async function searchMyLibrary(query: string): Promise<SearchLibraryResult> {
  const { supabase, userId } = await requireUser();
  try {
    return await searchLibrary(supabase, userId, query);
  } catch {
    return { mode: "unavailable", message: "Search isn't working right now. Try again in a moment." };
  }
}
