import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getUserEmbeddings, embeddingModelTag } from "@/lib/ai/embeddings";

type TypedClient = SupabaseClient<Database>;

/**
 * Search over the person's own library.
 *
 * SEARCHES `source_chunks`, NOT `lessons`, DELIBERATELY: only chunk embeddings are written by the book-processing
 * pipeline (worker-stages.ts's `embeddingStage`). `lessons.embedding` has a column and an index but nothing writes
 * to it, so a lesson search would apply cleanly and return zero rows for everyone forever. Chunks are real prose
 * from the book and the only text that is actually embedded.
 *
 * EMBEDDING MODEL MISMATCH: a chunk embedded under a provider the person no longer prefers (they had only a Google key
 * when the book was processed and have added an OpenAI key since) is invisible to a query embedded under today's
 * preferred provider: `match_source_chunks` compares an exact `embedding_model` string and never mixes models (vectors
 * from different models are not on the same axes, so a distance between them is meaningless). Accepted, not hidden.
 */

export interface SearchHit {
  chunkId: string;
  bookId: string;
  bookTitle: string;
  excerpt: string;
  pageStart: number | null;
  pageEnd: number | null;
  /** Cosine similarity (1 - distance), null for a text-fallback hit -- there is no meaningful single ranking score for a plain substring match. */
  similarity: number | null;
}

export type SearchLibraryResult =
  /**
   * `unindexedHits`: plain text matches in books (or parts of books) that have no search-by-meaning index for the key in use (never indexed, or
   * indexed under another provider). A book that was added before a key existed is still found, with a line saying why it is a plain match.
   * Nothing is indexed by searching: this only reads.
   */
  | { mode: "semantic"; hits: SearchHit[]; unindexedHits: SearchHit[] }
  | { mode: "text"; hits: SearchHit[] }
  | { mode: "unavailable"; message: string };

const MATCH_COUNT = 8;
const TEXT_FALLBACK_LIMIT = 8;
const EXCERPT_LENGTH = 240;
const MIN_QUERY_LENGTH = 2;
/** A search phrase, not a document: a longer query is cut before it is embedded, which bounds what one search can cost. */
const MAX_QUERY_LENGTH = 500;

function excerpt(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= EXCERPT_LENGTH ? trimmed : `${trimmed.slice(0, EXCERPT_LENGTH).trimEnd()}…`;
}

/** Escapes `%`/`_`/`\` so a query containing them is a literal substring match, not a wildcard someone typed by accident. */
function escapeForIlike(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface ChunkWithBook {
  id: string;
  book_id: string;
  text: string;
  page_start: number | null;
  page_end: number | null;
  books: { title: string } | { title: string }[] | null;
}

function bookTitleOf(row: ChunkWithBook): string {
  const books = row.books;
  if (!books) return "Untitled";
  return Array.isArray(books) ? (books[0]?.title ?? "Untitled") : books.title;
}

/**
 * Plain substring matches in the person's own chunks. `notIndexedFor`: only the chunks the search by meaning cannot see for this model
 * (no vector, or a vector made by another model).
 */
async function plainTextHits(supabase: TypedClient, userId: string, query: string, notIndexedFor?: string): Promise<SearchHit[]> {
  let request = supabase
    .from("source_chunks")
    // books!inner + deleted_at is null: the chunks of a hidden (deleted) book are not searchable. The table's own row rule does not look at the book.
    .select("id, book_id, text, page_start, page_end, books!inner(title, deleted_at)")
    .eq("user_id", userId)
    .is("books.deleted_at", null)
    .ilike("text", `%${escapeForIlike(query)}%`);
  if (notIndexedFor) request = request.or(`embedding.is.null,embedding_model.is.null,embedding_model.neq."${notIndexedFor}"`);
  const { data, error } = await request.order("sort_order", { ascending: true }).limit(TEXT_FALLBACK_LIMIT);
  if (error) throw error;

  return ((data ?? []) as ChunkWithBook[]).map((row) => ({
    chunkId: row.id,
    bookId: row.book_id,
    bookTitle: bookTitleOf(row),
    excerpt: excerpt(row.text),
    pageStart: row.page_start,
    pageEnd: row.page_end,
    similarity: null,
  }));
}

async function textFallbackSearch(supabase: TypedClient, userId: string, query: string): Promise<SearchLibraryResult> {
  return { mode: "text", hits: await plainTextHits(supabase, userId, query) };
}

/**
 * Never throws on a degraded path: `no_key` and `unavailable` are real, named states a caller renders honestly. A
 * database error does throw (the caller turns it into a message).
 */
export async function searchLibrary(supabase: TypedClient, userId: string, rawQuery: string): Promise<SearchLibraryResult> {
  const query = rawQuery.trim().slice(0, MAX_QUERY_LENGTH);
  if (query.length < MIN_QUERY_LENGTH) return { mode: "text", hits: [] };

  const embedResult = await getUserEmbeddings(supabase, userId, [query]);

  if (embedResult.status === "unavailable") {
    // A real attempt was made and failed (spend limit, provider error,
    // timeout) -- surfaced honestly rather than silently swapped for a
    // text search that would look like the query "just didn't match."
    return { mode: "unavailable", message: embedResult.message };
  }

  if (embedResult.status === "no_key") {
    return textFallbackSearch(supabase, userId, query);
  }

  const model = embeddingModelTag(embedResult.provider);
  const vectorLiteral = `[${embedResult.embeddings[0]!.join(",")}]`;
  const [{ data, error }, unindexedHits] = await Promise.all([
    supabase.rpc("match_source_chunks", {
      p_query_embedding: vectorLiteral,
      p_embedding_model: model,
      p_match_count: MATCH_COUNT,
    }),
    // The extra lookup is only a help: if it fails the meaning search still answers (its own error is the one that matters).
    plainTextHits(supabase, userId, query, model).catch(() => [] as SearchHit[]),
  ]);
  if (error) throw error;

  const hits: SearchHit[] = (data ?? []).map((row) => ({
    chunkId: row.id,
    bookId: row.book_id,
    bookTitle: row.book_title,
    excerpt: excerpt(row.text),
    pageStart: row.page_start,
    pageEnd: row.page_end,
    similarity: row.similarity,
  }));
  return { mode: "semantic", hits, unindexedHits };
}
