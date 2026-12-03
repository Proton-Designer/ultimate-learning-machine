import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";

type TypedClient = SupabaseClient<Database>;

/** Saved stories (database file 20261203000300). Every call asks for the person's own rows; the database holds the same rule, and that a story's lesson is theirs. */

export interface Story {
  title: string;
  story: string;
}
export interface ListedStory extends Story {
  lessonId: string;
  bookId: string;
  bookTitle: string;
}

export const MAX_LISTED = 100;
/** Rows looked at to fill the list (stories of binned books or rejected lessons are left out of it). */
const MAX_ROWS = 400;
const PAGE = 200;

export async function loadStories(client: TypedClient, userId: string, lessonIds: readonly string[]): Promise<{ available: boolean; stories: Map<string, Story> }> {
  const stories = new Map<string, Story>();
  for (let from = 0; from < lessonIds.length; from += PAGE) {
    const { data, error } = await client.from("lesson_stories").select("lesson_id, title, story").eq("user_id", userId).in("lesson_id", lessonIds.slice(from, from + PAGE));
    if (isTableMissing(error)) return { available: false, stories: new Map() };
    if (error) throw error;
    for (const row of data ?? []) stories.set(row.lesson_id, { title: row.title, story: row.story });
  }
  return { available: true, stories };
}

/** The person's stories, newest first, only for active lessons of ready books that are not in the bin. */
export async function listStories(client: TypedClient, userId: string): Promise<{ available: boolean; stories: ListedStory[]; more: boolean }> {
  const saved = await client.from("lesson_stories").select("lesson_id, title, story, made_at").eq("user_id", userId).order("made_at", { ascending: false }).order("lesson_id", { ascending: true }).limit(MAX_ROWS);
  if (isTableMissing(saved.error)) return { available: false, stories: [], more: false };
  if (saved.error) throw saved.error;
  const rows = saved.data ?? [];

  const lessonBook = new Map<string, string>();
  for (let from = 0; from < rows.length; from += PAGE) {
    const ids = rows.slice(from, from + PAGE).map((r) => r.lesson_id);
    const { data, error } = await client.from("lessons").select("id, book_id").eq("user_id", userId).eq("status", "active").in("id", ids);
    if (error) throw error;
    for (const l of data ?? []) lessonBook.set(l.id, l.book_id);
  }
  const bookTitle = new Map<string, string>();
  const bookIds = [...new Set(lessonBook.values())];
  for (let from = 0; from < bookIds.length; from += PAGE) {
    const { data, error } = await client.from("books").select("id, title").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).in("id", bookIds.slice(from, from + PAGE));
    if (error) throw error;
    for (const b of data ?? []) bookTitle.set(b.id, b.title);
  }

  const usable = rows.flatMap((r) => {
    const bookId = lessonBook.get(r.lesson_id);
    const title = bookId === undefined ? undefined : bookTitle.get(bookId);
    return bookId === undefined || title === undefined ? [] : [{ lessonId: r.lesson_id, bookId, bookTitle: title, title: r.title, story: r.story }];
  });
  return { available: true, stories: usable.slice(0, MAX_LISTED), more: usable.length > MAX_LISTED || rows.length === MAX_ROWS };
}

export async function saveStory(client: TypedClient, userId: string, lessonId: string, story: Story): Promise<void> {
  const { error } = await client.from("lesson_stories").upsert({ user_id: userId, lesson_id: lessonId, ...story, made_at: new Date().toISOString() }, { onConflict: "user_id,lesson_id" });
  if (error) throw error;
}

export async function removeStory(client: TypedClient, userId: string, lessonId: string): Promise<void> {
  const { error } = await client.from("lesson_stories").delete().eq("user_id", userId).eq("lesson_id", lessonId);
  if (error) throw error;
}
