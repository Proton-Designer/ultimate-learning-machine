import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOOKS_BUCKET, readerFolder } from "./paths";

/** Removes every object in a book's reader folder (source.* and reader-v1.json). Best-effort. The folder is built from the session's user id. */
export async function removeReaderObjects(db: SupabaseClient, userId: string, bookId: string): Promise<void> {
  const folder = readerFolder(userId, bookId);
  const { data } = await db.storage.from(BOOKS_BUCKET).list(folder, { limit: 100 });
  const names = (data ?? []).map((o) => `${folder}/${o.name}`);
  if (names.length) await db.storage.from(BOOKS_BUCKET).remove(names);
}
