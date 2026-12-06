import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";
import { isOwnedStoragePath } from "@/lib/self-mastery/ingestion/storage-path";
import { DELETE_TRIES_LIMIT, DELETE_TRIES_WINDOW_SECONDS, type AccountServerOps } from "./delete-account";

/**
 * THE ONLY PLACE the server key is used to delete an account. Small on purpose, and bound to ONE person:
 * `accountServerOps(userId)` is called by exactly one caller (app/(app)/settings/account-actions.ts) with the SESSION's own id, and
 * every operation below acts on that id and nothing else: there is no function here that takes another id, a list of ids or a
 * path from the caller. The source guard (lib/auth/source-guards.ts, findAccountDeletionProblems) keeps it that way.
 *
 * The server key is used for what the signed-in person's own client cannot or should not do: list and remove their files in Storage
 * (after the account is gone there is no session to do it with), run purge_user_data (server-only; it also queues the files, in the
 * same transaction), count password tries, and ask the auth service whether the account still exists. Before the purge it only READS.
 */
const BOOKS_BUCKET = "books";
/** The palace walk videos and their stop frames (database file 20261206000100): one folder per person, emptied after the account is gone. */
const WALKS_BUCKET = "walks";
const PAGE = 100;
const INSERT_CHUNK = 500;
const MAX_LIST_DEPTH = 3;

export function accountServerOps(userId: string): AccountServerOps {
  if (typeof userId !== "string" || userId.length === 0 || userId.includes("/")) throw new Error("accountServerOps needs the signed-in person's id");
  const db = () => createServiceRoleClient();
  const triesKey = `delete-account:${userId}`;

  /** Every object under the person's own folder (and the books' file_path values), as owned paths. */
  async function ownedPaths(): Promise<string[]> {
    const supabase = db();
    const found = new Set<string>();

    const walk = async (folder: string, depth: number): Promise<void> => {
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await supabase.storage.from(BOOKS_BUCKET).list(folder, { limit: PAGE, offset, sortBy: { column: "name", order: "asc" } });
        if (error) throw new Error(`listing ${BOOKS_BUCKET}/${folder} failed: ${error.message}`);
        const entries = data ?? [];
        for (const entry of entries) {
          const full = `${folder}/${entry.name}`;
          // A folder has no id; a file has one. Our own layout is flat, so a deeper folder is rare, but it is followed (bounded).
          if (entry.id === null || entry.id === undefined) {
            if (depth < MAX_LIST_DEPTH) await walk(full, depth + 1);
          } else {
            found.add(full);
          }
        }
        if (entries.length < PAGE) break;
      }
    };
    await walk(userId, 1);

    const { data: books, error: booksError } = await untypedFrom(supabase, "books").select("file_path").eq("user_id", userId).not("file_path", "is", null).returns<{ file_path: string }[]>();
    if (booksError) throw new Error(`reading the books' files failed: ${booksError.message}`);
    for (const b of books ?? []) found.add(b.file_path);

    return [...found].filter((p) => isOwnedStoragePath(userId, p));
  }

  /** Removes every file in the person's own walks folder (videos at the top, frames one folder down). Run only after the account is gone. */
  async function removeWalks(): Promise<void> {
    const bucket = db().storage.from(WALKS_BUCKET);
    const files: string[] = [];
    const walk = async (folder: string, depth: number): Promise<void> => {
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await bucket.list(folder, { limit: PAGE, offset, sortBy: { column: "name", order: "asc" } });
        if (error) throw new Error(error.message);
        const entries = data ?? [];
        for (const entry of entries) {
          const full = `${folder}/${entry.name}`;
          if (entry.id === null || entry.id === undefined) {
            if (depth < MAX_LIST_DEPTH) await walk(full, depth + 1);
          } else files.push(full);
        }
        if (entries.length < PAGE) break;
      }
    };
    await walk(userId, 1);
    const owned = files.filter((p) => isOwnedStoragePath(userId, p));
    for (let i = 0; i < owned.length; i += PAGE) await bucket.remove(owned.slice(i, i + PAGE));
  }

  return {
    async consumeTry() {
      const { data, error } = await db().rpc("mcp_rate_limit_consume", { p_keys: [triesKey], p_limits: [DELETE_TRIES_LIMIT], p_window_seconds: DELETE_TRIES_WINDOW_SECONDS });
      if (error) throw new Error(error.message);
      const answer = (data ?? {}) as { allowed?: unknown; retry_after_seconds?: unknown };
      if (answer.allowed === true) return { allowed: true };
      if (answer.allowed === false) return { allowed: false, retryAfterSeconds: typeof answer.retry_after_seconds === "number" ? answer.retry_after_seconds : DELETE_TRIES_WINDOW_SECONDS };
      throw new Error("the try counter gave an answer nobody understands");
    },

    async listFiles() {
      return await ownedPaths();
    },

    async purge(paths: string[]) {
      // the list goes IN the purge call: the database puts it on the clean-up list in the same transaction that deletes the account
      const { error } = await db().rpc("purge_user_data", { p_user_id: userId, p_paths: paths });
      if (error) throw new Error(error.message);
    },

    async isGone() {
      const { data, error } = await db().auth.admin.getUserById(userId);
      if (error) {
        if (error.status === 404 || (error as { code?: string }).code === "user_not_found") return true;
        throw new Error(error.message);
      }
      return data?.user == null;
    },

    async removeFiles() {
      try {
        await removeWalks();
      } catch {
        // best effort: the walk files are private to a folder no one can sign in as any more
      }
      try {
        const supabase = db();
        // the account is gone, so listing again and queueing is safe: a file uploaded between the first listing and the purge goes too
        try {
          const now = await ownedPaths();
          if (now.length > 0) {
            const { data: existing } = await untypedFrom(supabase, "pending_storage_deletions").select("storage_path").eq("user_id", userId).returns<{ storage_path: string }[]>();
            const have = new Set((existing ?? []).map((r) => r.storage_path));
            const missing = now.filter((p) => !have.has(p));
            for (let i = 0; i < missing.length; i += INSERT_CHUNK) {
              await untypedFrom(supabase, "pending_storage_deletions").insert(missing.slice(i, i + INSERT_CHUNK).map((storage_path) => ({ storage_path, user_id: userId })));
            }
          }
        } catch {
          // the second listing is best effort: what the purge queued is still removed below
        }
        for (;;) {
          const { data: rows, error } = await untypedFrom(supabase, "pending_storage_deletions").select("id, storage_path").eq("user_id", userId).lt("attempts", 5).order("created_at", { ascending: true }).limit(PAGE).returns<{ id: string; storage_path: string }[]>();
          if (error || !rows || rows.length === 0) break;
          const runnable = rows.filter((r) => isOwnedStoragePath(userId, r.storage_path));
          const { error: removeError } = await supabase.storage.from(BOOKS_BUCKET).remove(runnable.map((r) => r.storage_path));
          if (removeError) {
            // stays on the list for the drain (which counts attempts and parks what keeps failing)
            await untypedFrom(supabase, "pending_storage_deletions").update({ last_error: removeError.message.slice(0, 500) }).in("id", rows.map((r) => r.id));
            break;
          }
          await untypedFrom(supabase, "pending_storage_deletions").delete().in("id", rows.map((r) => r.id));
          if (rows.length < PAGE) break;
        }
        const { count, error: countError } = await untypedFrom(supabase, "pending_storage_deletions").select("id", { count: "exact", head: true }).eq("user_id", userId);
        return { remaining: countError ? null : (count ?? 0) };
      } catch {
        return { remaining: null };
      }
    },

    async forgetTries() {
      try {
        await db().from("mcp_rate_limit_buckets").delete().eq("bucket_key", triesKey);
      } catch {
        // the counter row is harmless; it is pruned by mcp_rate_limit_prune
      }
    },
  };
}
