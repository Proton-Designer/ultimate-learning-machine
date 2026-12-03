import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { IDEAS_PER_BOOK } from "./rules";

type TypedClient = SupabaseClient<Database>;

/** Reading for "How would both authors handle this?". Every read asks for the person's own rows (the row rules hold the same). A failed read throws. */

const PAGE = 1000;
const IDS = 100;

export interface FinishedBook {
  bookId: string;
  title: string;
  author: string | null;
}

/** The person's own ready books out of the bin that have at least one idea, by title. */
export async function loadFinishedBooks(client: TypedClient, userId: string): Promise<FinishedBook[]> {
  const books: { id: string; title: string; author: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client.from("books").select("id, title, author").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).order("title").order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    books.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }
  const withIdeas = new Set<string>();
  for (let at = 0; at < books.length; at += IDS) {
    const some = books.slice(at, at + IDS).map((b) => b.id);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client.from("lessons").select("book_id").eq("user_id", userId).eq("status", "active").in("book_id", some).order("book_id").order("id").range(from, from + PAGE - 1);
      if (error) throw error;
      for (const row of data ?? []) withIdeas.add(row.book_id);
      if ((data ?? []).length < PAGE) break;
    }
  }
  return books.filter((b) => withIdeas.has(b.id)).map((b) => ({ bookId: b.id, title: b.title, author: b.author }));
}

export interface Idea {
  lessonId: string;
  title: string;
  claim: string | null;
  action: string | null;
}
export interface BookIdeas extends FinishedBook {
  /** The ideas that will be sent. */
  ideas: Idea[];
  /** How many the book has. */
  total: number;
}

/** One book's ideas to send; null unless it is the person's own ready book out of the bin with at least one idea. */
export async function loadBookIdeas(client: TypedClient, userId: string, bookId: string): Promise<BookIdeas | null> {
  const book = await client.from("books").select("title, author").eq("id", bookId).eq("user_id", userId).eq("status", "ready").is("deleted_at", null).maybeSingle();
  if (book.error) throw book.error;
  if (!book.data) return null;
  const { data, error, count } = await client
    .from("lessons")
    .select("id, title, core_claim, action_template", { count: "exact" })
    .eq("user_id", userId)
    .eq("book_id", bookId)
    .eq("status", "active")
    .order("rank", { ascending: true, nullsFirst: false })
    .order("id")
    .limit(IDEAS_PER_BOOK);
  if (error) throw error;
  if (!data || data.length === 0) return null;
  return {
    bookId,
    title: book.data.title,
    author: book.data.author,
    ideas: data.map((l) => ({ lessonId: l.id, title: l.title, claim: l.core_claim, action: l.action_template })),
    total: count ?? data.length,
  };
}
