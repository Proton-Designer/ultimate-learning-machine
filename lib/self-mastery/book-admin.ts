import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwnedStoragePath } from "./ingestion/storage-path";
import { removeReaderObjects } from "@/lib/reader/server/objects";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

/**
 * Rename and delete a book, for the library screens. Plain functions over the caller's OWN client (row security applies),
 * so they test without a request. Expected failures are VALUES ({ ok: false, message }), never thrown errors: the message is
 * safe to show a person, and a thrown server-action error would be redacted to a generic one in production.
 */

const BOOKS_BUCKET = "books";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TITLE_CHARS = 200;
export const MAX_AUTHOR_CHARS = 200;
const GENERIC = "Something went wrong. Try again in a moment.";

export type BookAdminFailure = { ok: false; message: string };

class InputError extends Error {}

function parseUuid(value: unknown): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) throw new InputError("That book id isn't valid.");
  return value.toLowerCase();
}

function parseTitle(value: unknown): string {
  if (typeof value !== "string") throw new InputError("Give this book a title.");
  const title = storable(value).replace(/\s+/g, " ").trim();
  if (!title) throw new InputError("Give this book a title.");
  return cutWhole(title, MAX_TITLE_CHARS);
}

function parseAuthor(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new InputError("That author isn't valid.");
  const author = storable(value).replace(/\s+/g, " ").trim();
  return author ? cutWhole(author, MAX_AUTHOR_CHARS) : null;
}

/** The text of any thrown value: an Error's message, a database error's message, or its JSON. Used only for the server log. */
function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") return (err as { message: string }).message;
  try { return JSON.stringify(err) ?? String(err); } catch { return String(err); }
}

async function guard<T>(fn: () => Promise<T | BookAdminFailure>): Promise<T | BookAdminFailure> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof InputError) return { ok: false, message: err.message };
    // A database error from the client is a plain object ({ message, code, ... }), not an Error: log its message, never an empty {}.
    console.error("[book-admin]", describeError(err));
    return { ok: false, message: GENERIC };
  }
}

export async function renameBookCore(
  db: SupabaseClient,
  userId: string,
  rawBookId: unknown,
  rawEdits: unknown,
): Promise<{ ok: true } | BookAdminFailure> {
  return guard(async () => {
    const bookId = parseUuid(rawBookId);
    if (typeof rawEdits !== "object" || rawEdits === null) throw new InputError("Give this book a title.");
    const edits = rawEdits as Record<string, unknown>;
    const patch: { title: string; author?: string | null } = { title: parseTitle(edits.title) };
    if (edits.author !== undefined) patch.author = parseAuthor(edits.author);
    const { data, error } = await db.from("books").update(patch).eq("id", bookId).eq("user_id", userId).select("id");
    if (error) throw error;
    if (!data?.length) throw new InputError("That book wasn't found.");
    return { ok: true } as const;
  });
}

/**
 * Removes a book through the delete_book function: a book with no review history is deleted for good, otherwise it is hidden
 * (so lessons that point at it keep resolving). The original file is removed only on a real delete, and only when its path
 * is inside the owner's own folder.
 */
export async function deleteBookCore(
  db: SupabaseClient,
  userId: string,
  rawBookId: unknown,
): Promise<{ ok: true; hardDeleted: boolean } | BookAdminFailure> {
  return guard(async () => {
    const bookId = parseUuid(rawBookId);
    const { data, error } = await db.rpc("delete_book", { p_book_id: bookId });
    if (error) throw error;
    const result = (data ?? {}) as { hard_deleted?: boolean; storage_path?: string | null };
    const hardDeleted = result.hard_deleted === true;
    if (hardDeleted) {
      // The reader's own files (its document and source copy). Only on a real delete: a hidden book can come back. Best-effort.
      try {
        await removeReaderObjects(db, userId, bookId);
      } catch (err) {
        console.error("[book-admin] could not remove the reader files of a deleted book", err instanceof Error ? err.message : err);
      }
    }
    if (hardDeleted && result.storage_path) {
      if (isOwnedStoragePath(userId, result.storage_path)) {
        await db.storage.from(BOOKS_BUCKET).remove([result.storage_path]);
      } else {
        console.error(`[book-admin] stored path of book ${bookId} is outside its owner's folder; not removing anything`);
      }
    }
    return { ok: true, hardDeleted } as const;
  });
}
