import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

/** Keeps the notes given with an upload until the book's lessons exist (database file 20261222000100). A retry of the same upload replaces them. */
export async function keepNotes(client: TypedClient, userId: string, bookId: string, body: string): Promise<boolean> {
  const { error } = await client.from("book_notes").insert({ user_id: userId, book_id: bookId, body, waiting: body });
  if (!error) return true;
  if (error.code !== "23505") return false;
  // changing comes second and is asked for by itself: only the two texts of a row may be changed, so an "upsert" would be refused
  const again = await client.from("book_notes").update({ body, waiting: body }).eq("user_id", userId).eq("book_id", bookId);
  return !again.error;
}

/** The notes of a book, or null when there are none (also before the database file is applied). A failed read throws. */
export async function readNotes(client: TypedClient, userId: string, bookId: string): Promise<{ body: string; waiting: string } | null> {
  const { data, error } = await client.from("book_notes").select("body, waiting").eq("user_id", userId).eq("book_id", bookId).maybeSingle();
  if (isTableMissing(error)) return null;
  if (error) throw error;
  return data;
}

/** What isn't in a lesson yet. Changes nothing for a book added without notes. False when it wasn't saved. */
export async function setWaiting(client: TypedClient, userId: string, bookId: string, waiting: string): Promise<boolean> {
  const { error } = await client.from("book_notes").update({ waiting }).eq("user_id", userId).eq("book_id", bookId);
  return !error || isTableMissing(error);
}
