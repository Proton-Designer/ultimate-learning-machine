"use server";

import { requireUser } from "@/lib/supabase/auth";
import { searchLibrary, type SearchLibraryResult } from "@/lib/self-mastery/semantic-search";
import { SEARCH_MAX_CHARS, textInput } from "@/lib/self-mastery/action-input";

export type { SearchLibraryResult, SearchHit } from "@/lib/self-mastery/semantic-search";

/** Thin wrapper over searchLibrary (lib/self-mastery/semantic-search.ts). A failure is an honest message, never a crash. */
export async function searchMyLibrary(query: string): Promise<SearchLibraryResult> {
  const { supabase, userId } = await requireUser();
  try {
    // A value that is not text is an empty search; the text is cut to SEARCH_MAX_CHARS here as well as inside searchLibrary.
    return await searchLibrary(supabase, userId, textInput(query, SEARCH_MAX_CHARS));
  } catch {
    return { mode: "unavailable", message: "Search isn't working right now. Try again in a moment." };
  }
}
