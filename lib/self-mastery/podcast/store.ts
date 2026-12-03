import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { fromScript, toScript, type Line } from "./script";
import { buildTopics, type LessonRow, type SavedPart, type Topic } from "./topics";

type TypedClient = SupabaseClient<Database>;

/** A book's podcast (database file 20261203000500). Every call asks for the person's own rows; the database holds the same rule, and that a part's lesson is theirs. */

export interface Part extends SavedPart {
  title: string;
  lines: Line[];
}
export interface Podcast {
  bookId: string;
  bookTitle: string;
  /** False while the database file is not applied. */
  available: boolean;
  topics: Topic<Part>[];
}

const PAGE = 1000;
const IDS = 200;

/** The person's own ready book that is not in the bin, with its topics and saved parts; null for any other book. A failed read throws: it is never "nothing yet". */
export async function loadPodcast(client: TypedClient, userId: string, bookId: string): Promise<Podcast | null> {
  const book = await client.from("books").select("id, title").eq("id", bookId).eq("user_id", userId).eq("status", "ready").is("deleted_at", null).maybeSingle();
  if (book.error) throw book.error;
  if (!book.data) return null;

  const lessons: LessonRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from("lessons")
      .select("id, title, status, section_id")
      .eq("book_id", bookId)
      .eq("user_id", userId)
      .order("rank", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    lessons.push(...(data ?? []).map((l) => ({ id: l.id, title: l.title, active: l.status === "active", sectionId: l.section_id })));
    if ((data ?? []).length < PAGE) break;
  }
  const sections = await client.from("book_sections").select("id, title").eq("book_id", bookId).eq("user_id", userId).limit(PAGE);
  if (sections.error) throw sections.error;

  const parts: Part[] = [];
  for (let from = 0; from < lessons.length; from += IDS) {
    const { data, error } = await client
      .from("podcast_episodes")
      .select("lesson_id, lesson_ids, title, script")
      .eq("user_id", userId)
      .in("lesson_id", lessons.slice(from, from + IDS).map((l) => l.id));
    if (isTableMissing(error)) return { bookId, bookTitle: book.data.title, available: false, topics: [] };
    if (error) throw error;
    parts.push(...(data ?? []).map((r) => ({ lessonId: r.lesson_id, lessonIds: r.lesson_ids, title: r.title, lines: fromScript(r.script) })));
  }
  // a book with no lessons has no row to ask about: the table is still looked for, so "not set up" is said
  if (lessons.length === 0) {
    const probe = await client.from("podcast_episodes").select("lesson_id").eq("user_id", userId).limit(1);
    if (isTableMissing(probe.error)) return { bookId, bookTitle: book.data.title, available: false, topics: [] };
    if (probe.error) throw probe.error;
  }
  return { bookId, bookTitle: book.data.title, available: true, topics: buildTopics(lessons, sections.data ?? [], parts) };
}

export async function savePart(client: TypedClient, userId: string, lessonIds: string[], episode: { title: string; lines: Line[] }): Promise<void> {
  const { error } = await client
    .from("podcast_episodes")
    .upsert({ user_id: userId, lesson_id: lessonIds[0]!, lesson_ids: lessonIds, title: episode.title, script: toScript(episode.lines), made_at: new Date().toISOString() }, { onConflict: "user_id,lesson_id" });
  if (error) throw error;
}

export async function removePart(client: TypedClient, userId: string, lessonId: string): Promise<void> {
  const { error } = await client.from("podcast_episodes").delete().eq("user_id", userId).eq("lesson_id", lessonId);
  if (error) throw error;
}
