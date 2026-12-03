import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { fromScript, toScript, type Line } from "./script";
import { buildTopics, inBookOrder, type LessonRow, type SavedPart, type Topic } from "./topics";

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

  const read: (LessonRow & { chunkId: string | null; page: number | null; rank: number | null })[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from("lessons")
      .select("id, title, status, section_id, source_chunk_id, page_ref, rank")
      .eq("book_id", bookId)
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    read.push(...(data ?? []).map((l) => ({ id: l.id, title: l.title, active: l.status === "active", sectionId: l.section_id, chunkId: l.source_chunk_id, page: l.page_ref, rank: l.rank })));
    if ((data ?? []).length < PAGE) break;
  }
  const chunkIds = [...new Set(read.flatMap((l) => (l.chunkId ? [l.chunkId] : [])))];
  const passages = new Map<string, number>();
  for (let from = 0; from < chunkIds.length; from += IDS) {
    const { data, error } = await client.from("source_chunks").select("id, sort_order").eq("book_id", bookId).eq("user_id", userId).in("id", chunkIds.slice(from, from + IDS));
    if (error) throw error;
    for (const c of data ?? []) passages.set(c.id, c.sort_order);
  }
  const lessons = inBookOrder(read.map((l) => ({ ...l, passage: l.chunkId ? (passages.get(l.chunkId) ?? null) : null })));
  const sections = await client.from("book_sections").select("id, title, sort_order").eq("book_id", bookId).eq("user_id", userId).limit(PAGE);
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
  return { bookId, bookTitle: book.data.title, available: true, topics: buildTopics(lessons, (sections.data ?? []).map((s) => ({ id: s.id, title: s.title, sortOrder: s.sort_order })), parts) };
}

export interface ListedPart {
  title: string;
  bookTitle: string;
  lines: Line[];
}

/** The person's newest saved parts across their books, at most `max`, only of active lessons of ready books that are not in the bin. A failed read throws. */
export async function listNewestParts(client: TypedClient, userId: string, max: number): Promise<ListedPart[]> {
  // more rows than asked for: parts of binned books or rejected lessons are passed over
  const saved = await client.from("podcast_episodes").select("lesson_id, title, script, made_at").eq("user_id", userId).order("made_at", { ascending: false }).order("lesson_id", { ascending: true }).limit(max * 5);
  if (isTableMissing(saved.error)) return [];
  if (saved.error) throw saved.error;
  const rows = saved.data ?? [];
  if (rows.length === 0) return [];
  const lessons = await client.from("lessons").select("id, book_id").eq("user_id", userId).eq("status", "active").in("id", rows.map((r) => r.lesson_id));
  if (lessons.error) throw lessons.error;
  const bookOf = new Map((lessons.data ?? []).map((l) => [l.id, l.book_id]));
  const bookIds = [...new Set(bookOf.values())];
  if (bookIds.length === 0) return [];
  const books = await client.from("books").select("id, title").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).in("id", bookIds);
  if (books.error) throw books.error;
  const titles = new Map((books.data ?? []).map((b) => [b.id, b.title]));
  return rows
    .flatMap((r) => {
      const bookTitle = titles.get(bookOf.get(r.lesson_id) ?? "");
      const lines = fromScript(r.script);
      return bookTitle === undefined || lines.length === 0 ? [] : [{ title: r.title, bookTitle, lines }];
    })
    .slice(0, max);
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
