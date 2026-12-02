import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwnedStoragePath } from "@/lib/self-mastery/ingestion/storage-path";

const BOOKS_BUCKET = "books";

/**
 * What Storage itself says about a stored book file: its REAL size and content type (the object's own metadata), read
 * without downloading it. Never use books.file_size_bytes or anything the browser sent for this: the owner can edit the
 * first, and the browser controls the rest.
 *
 *   found    - the object exists; size and mimetype come from Storage (null when Storage did not report them)
 *   missing  - nothing is stored under that path
 *   error    - Storage could not be asked (retry later; this is NOT "fine")
 */
export type StoredObjectInfo =
  | { status: "found"; size: number | null; mimetype: string | null }
  | { status: "missing" }
  | { status: "error"; message: string };

export async function readStoredObjectInfo(supabase: SupabaseClient, ownerUserId: string, path: string): Promise<StoredObjectInfo> {
  // Same wall as the code that opens the file: only a path inside the owner's folder is ever looked up.
  if (!isOwnedStoragePath(ownerUserId, path)) return { status: "missing" };
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, slash);
  const name = path.slice(slash + 1);
  try {
    const { data, error } = await supabase.storage.from(BOOKS_BUCKET).list(folder, { search: name, limit: 100 });
    if (error) return { status: "error", message: error.message };
    const object = (data ?? []).find((f) => f.name === name);
    if (!object) return { status: "missing" };
    const meta = (object.metadata ?? null) as { size?: unknown; mimetype?: unknown } | null;
    const size = typeof meta?.size === "number" && Number.isFinite(meta.size) ? meta.size : null;
    const mimetype = typeof meta?.mimetype === "string" ? meta.mimetype : null;
    return { status: "found", size, mimetype };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
}
