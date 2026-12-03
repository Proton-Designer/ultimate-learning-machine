import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";

type TypedClient = SupabaseClient<Database>;
export type Goals = { available: boolean; goals: { bookId: string; goal: string }[] };

/** The person's goals, one per book at most, only of books that are not deleted. `available` is false until database file 20261203000900 is applied. */
export async function listGoals(client: TypedClient, userId: string): Promise<Goals> {
  const found = await client.from("book_goals").select("book_id, goal").eq("user_id", userId).order("book_id").limit(1000);
  if (isTableMissing(found.error)) return { available: false, goals: [] };
  if (found.error) throw found.error;
  const ids = (found.data ?? []).map((g) => g.book_id);
  const books = ids.length === 0 ? { data: [], error: null } : await client.from("books").select("id").eq("user_id", userId).is("deleted_at", null).in("id", ids);
  if (books.error) throw books.error;
  const there = new Set((books.data ?? []).map((b) => b.id));
  return { available: true, goals: (found.data ?? []).filter((g) => there.has(g.book_id)).map((g) => ({ bookId: g.book_id, goal: g.goal })) };
}

/**
 * Sets (a text) or removes (null) the goal of one of the person's own books. Throws when it was not saved. Changing comes first and adding second, never as one
 * "upsert": that would ask for the right to change every column, and only the goal may be changed.
 */
export async function setGoal(client: TypedClient, userId: string, bookId: string, goal: string | null): Promise<void> {
  if (goal === null) {
    const { error } = await client.from("book_goals").delete().eq("user_id", userId).eq("book_id", bookId);
    if (error) throw error;
    return;
  }
  const change = async () => {
    const { data, error } = await client.from("book_goals").update({ goal }).eq("user_id", userId).eq("book_id", bookId).select("book_id");
    if (error) throw error;
    return (data ?? []).length === 1;
  };
  if (await change()) return;
  const { error } = await client.from("book_goals").insert({ user_id: userId, book_id: bookId, goal });
  if (!error) return;
  // added by another tab a moment ago: then it can be changed
  if (error.code === "23505" && (await change())) return;
  throw error;
}
