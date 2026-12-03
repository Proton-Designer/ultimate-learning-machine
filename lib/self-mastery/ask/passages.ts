import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { findPhraseHref } from "@/lib/reader/find-word";
import { searchLibrary } from "@/lib/self-mastery/semantic-search";
import { passageTime } from "@/lib/self-mastery/sources/timestamps";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";
import { canOpenInReader, type BookStatus } from "@/lib/self-mastery/types";
import { PASSAGES_MAX, PASSAGE_CHARS, keywords, type Found, type Source } from "./rules";

type TypedClient = SupabaseClient<Database>;
/** Places kept for matches by words beside matches by meaning: a book with no search index is only found that way. */
const BY_MEANING = 6;
const PER_WORD = 20;

/** Chunks holding words of the question, the ones holding more of them first. Own rows, no hidden book. */
async function byWords(client: TypedClient, userId: string, question: string): Promise<string[]> {
  const score = new Map<string, number>();
  const found = await Promise.all(
    keywords(question).map(async (word) => {
      const { data, error } = await client.from("source_chunks").select("id, books!inner(deleted_at)").eq("user_id", userId).is("books.deleted_at", null).ilike("text", `%${word}%`).order("sort_order", { ascending: true }).limit(PER_WORD);
      if (error) throw error;
      return data ?? [];
    }),
  );
  for (const rows of found) for (const row of rows) score.set(row.id, (score.get(row.id) ?? 0) + 1);
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export type Passages = { status: "found"; sources: Source[]; found: Found } | { status: "none" } | { status: "unavailable"; message: string };

/** The passages of the person's own books to answer from: by meaning where their key and the books' index allow it, and by words. */
export async function findPassages(client: TypedClient, userId: string, query: string): Promise<Passages> {
  const search = await searchLibrary(client, userId, query);
  if (search.mode === "unavailable") return { status: "unavailable", message: search.message };
  const meaning = search.mode === "semantic" ? search.hits.map((h) => h.chunkId) : [];
  const words = [...(search.mode === "semantic" ? search.unindexedHits : search.hits).map((h) => h.chunkId), ...(await byWords(client, userId, query))];
  const ids = [...new Set([...meaning.slice(0, BY_MEANING), ...words, ...meaning.slice(BY_MEANING)])].slice(0, PASSAGES_MAX);
  if (ids.length === 0) return { status: "none" };

  const { data, error } = await client
    .from("source_chunks")
    .select("id, book_id, text, page_start, page_end, books!inner(title, deleted_at, status, reader_status, file_path)")
    .eq("user_id", userId)
    .is("books.deleted_at", null)
    .in("id", ids);
  if (error) throw error;
  const rows = new Map((data ?? []).map((r) => [r.id, r]));
  const sources: Source[] = [];
  for (const id of ids) {
    const row = rows.get(id);
    const book = row ? (Array.isArray(row.books) ? row.books[0] : row.books) : undefined;
    if (!row || !book || !row.text.trim()) continue;
    const inReader = canOpenInReader({ readerStatus: book.reader_status, status: book.status as BookStatus, hasFile: book.file_path != null });
    const shown = cutWhole(storable(row.text).trim(), PASSAGE_CHARS);
    const place = row.page_start === null ? (passageTime(row.text, shown) ?? "no page number") : row.page_end !== null && row.page_end !== row.page_start ? `pages ${row.page_start} to ${row.page_end}` : `page ${row.page_start}`;
    sources.push({ n: sources.length + 1, bookTitle: book.title, place, inReader, href: inReader ? findPhraseHref(`/read/${row.book_id}`, row.text.trim()) : `/library/${row.book_id}`, text: shown });
  }
  if (sources.length === 0) return { status: "none" };
  const usedMeaning = ids.some((id) => meaning.includes(id));
  const usedWords = ids.some((id) => !meaning.includes(id));
  return { status: "found", sources, found: usedMeaning ? (usedWords ? "both" : "meaning") : "words" };
}
