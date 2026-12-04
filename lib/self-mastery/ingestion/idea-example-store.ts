import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Keeping and reading an idea's example. It is an extra: neither call ever fails what it is part of. Before database file 20261203001800 is applied there
 * is no column: nothing is kept and nothing is shown.
 */

/** Keeps the example with the idea. One already there stays. */
export async function saveIdeaExample(client: SupabaseClient, userId: string, lessonId: string, example: string): Promise<void> {
  try {
    const { error } = await client.from("lessons").update({ ai_example: example }).eq("id", lessonId).eq("user_id", userId).is("ai_example", null);
    if (error) console.warn("[idea example] not kept", error.code);
  } catch {
    console.warn("[idea example] not kept");
  }
}

/** Lesson id -> its saved example. Empty when they can't be read. */
async function examplesFrom(read: () => PromiseLike<{ data: unknown; error: unknown }>): Promise<Map<string, string>> {
  try {
    const { data, error } = await read();
    if (error) return new Map();
    return new Map(((data ?? []) as { id: string; ai_example: string | null }[]).flatMap((row) => (row.ai_example ? [[row.id, row.ai_example] as const] : [])));
  } catch {
    return new Map();
  }
}

/** The examples of one book's ideas, in one read. */
export const loadIdeaExamples = (client: SupabaseClient, userId: string, bookId: string) =>
  examplesFrom(() => client.from("lessons").select("id, ai_example").eq("user_id", userId).eq("book_id", bookId).not("ai_example", "is", null));

/** The examples of a handful of ideas of any books (the feed's cards): their ids travel in the address of the read, so not for a long list. */
export const loadExamplesOfIdeas = async (client: SupabaseClient, userId: string, lessonIds: readonly string[]) =>
  lessonIds.length === 0 ? new Map<string, string>() : examplesFrom(() => client.from("lessons").select("id, ai_example").eq("user_id", userId).in("id", [...lessonIds]).not("ai_example", "is", null));
