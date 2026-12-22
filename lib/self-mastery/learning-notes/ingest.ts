import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { foldNotes } from "./fold";
import { linesOf, partsOf } from "./lines";
import { readNotes, setWaiting } from "./store";

/**
 * The notes given with an upload, folded in while the book is being finished: one part per call. Returns the next part's number, or null when there is
 * nothing more to do now. It NEVER fails the book: without a key, over the limit or on any problem the rest stays `waiting`, and the book's page offers it.
 * `index` null is the start; a book that is processed again starts over, because its lessons were made again too.
 */
export async function foldUploadNotes(client: SupabaseClient<Database>, userId: string, bookId: string, index: number | null): Promise<number | null> {
  try {
    const notes = await readNotes(client, userId, bookId);
    if (!notes) return null;
    const at = index ?? 0;
    const parts = partsOf(notes.body);
    const part = parts[at];
    if (!part) return null;
    const toDo = parts.slice(at).flat();
    // what is waiting is what is still to do, then the lines earlier parts couldn't place
    const earlier = index === null ? [] : linesOf(notes.waiting).slice(toDo.length);
    if (index === null && !(await setWaiting(client, userId, bookId, toDo.join("\n")))) return null;
    const result = await foldNotes(client, userId, bookId, part.join("\n"), "processing");
    if (result.status !== "done") return null;
    const saved = await setWaiting(client, userId, bookId, [...parts.slice(at + 1).flat(), ...earlier, ...result.left].join("\n"));
    return saved && at + 1 < parts.length ? at + 1 : null;
  } catch (e) {
    console.error(`[learning notes] book ${bookId} (while finishing):`, e);
    return null;
  }
}
