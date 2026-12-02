import type { SupabaseClient } from "@supabase/supabase-js";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";
import { ALL_SOURCE_EXTENSIONS } from "@/lib/self-mastery/upload-sources";
import { isOwnedStoragePath } from "./storage-path";

/**
 * Housekeeping for uploads that were never finished: a person closes the tab between "prepare" and "finalize", so a book row
 * sits at "uploading" and a half-uploaded (or fully uploaded, never queued) file may sit in Storage. The screen cancels on every failure
 * it can see; this catches the rest. Anything still "uploading" after an hour is removed: its file (under every extension it could have
 * been stored with) and then its row. If the file cannot be removed right now, its path goes on the clean-up list (the drain retries) and
 * the row is removed anyway, so nothing is left that only a person could find.
 *
 * Bounded (ABANDON_LIMIT rows per call, oldest first), idempotent, and never throws: a problem here must cost the processing run nothing.
 */
export const ABANDONED_AFTER_MS = 60 * 60 * 1000;
export const ABANDON_LIMIT = 25;
const BOOKS_BUCKET = "books";

export type AbandonedUploadsResult = { removed: number; queuedForCleanup: number };

export async function sweepAbandonedUploads(supabase: SupabaseClient, now: Date = new Date()): Promise<AbandonedUploadsResult> {
  const result: AbandonedUploadsResult = { removed: 0, queuedForCleanup: 0 };
  try {
    const cutoff = new Date(now.getTime() - ABANDONED_AFTER_MS).toISOString();
    const { data } = await untypedFrom(supabase, "books")
      .select("id, user_id")
      .eq("status", "uploading")
      .lt("created_at", cutoff)
      .order("created_at", { ascending: true })
      .limit(ABANDON_LIMIT)
      .returns<{ id: string; user_id: string }[]>();

    for (const book of data ?? []) {
      const paths = ALL_SOURCE_EXTENSIONS.map((ext) => `${book.user_id}/${book.id}.${ext}`).filter((p) => isOwnedStoragePath(book.user_id, p));
      const { error: removeError } = await supabase.storage.from(BOOKS_BUCKET).remove(paths);
      if (removeError) {
        const { error: queueError } = await untypedFrom(supabase, "pending_storage_deletions").insert(
          paths.map((storage_path) => ({ storage_path, user_id: book.user_id, last_error: removeError.message.slice(0, 500) })),
        );
        if (queueError) continue; // neither removed nor queued: keep the row so the next run tries again
        result.queuedForCleanup += paths.length;
      }
      // Only while still "uploading": a book that moved on in the meantime is not touched.
      const { error: deleteError } = await untypedFrom(supabase, "books").delete().eq("id", book.id).eq("status", "uploading");
      if (!deleteError) result.removed += 1;
    }
  } catch (e) {
    console.error("[ingestion] abandoned-upload sweep failed", e instanceof Error ? e.message : e);
  }
  return result;
}
