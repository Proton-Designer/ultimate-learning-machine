import "server-only";
import { requireUser } from "@/lib/supabase/auth";
import { readNotes } from "./store";

/** The person's notes from adding this book that aren't in a lesson yet; "" when there are none. A failed read throws. */
export async function loadWaitingNotes(bookId: string): Promise<string> {
  const { supabase, userId } = await requireUser();
  return (await readNotes(supabase, userId, bookId))?.waiting ?? "";
}
