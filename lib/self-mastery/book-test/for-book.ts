import "server-only";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { loadBookTestState, loadMasteredBooks, type BookTestState } from "./store";

export type BookTestForBook = { state: BookTestState; timeZone: string } | "failed";

/** What a book page says under "Final test". Never breaks the page: a failed read is said there. */
export async function loadBookTest(bookId: string): Promise<BookTestForBook> {
  try {
    const { supabase, userId } = await requireUser();
    const timeZone = (await getProfile())?.timezone ?? "UTC";
    return { state: await loadBookTestState(supabase, userId, bookId), timeZone };
  } catch {
    return "failed";
  }
}

/** The mastered marks of the library list. `failed`: they could not be read, which the list says: no mark must not read as "not mastered". */
export async function loadMasteredMarks(bookIds: string[]): Promise<{ mastered: Map<string, string>; timeZone: string; failed?: true }> {
  try {
    if (bookIds.length === 0) return { mastered: new Map(), timeZone: "UTC" };
    const { supabase, userId } = await requireUser();
    const timeZone = (await getProfile())?.timezone ?? "UTC";
    return { mastered: await loadMasteredBooks(supabase, userId, bookIds), timeZone };
  } catch {
    return { mastered: new Map(), timeZone: "UTC", failed: true };
  }
}
