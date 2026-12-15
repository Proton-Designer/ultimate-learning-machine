import "server-only";
import { placeInTranscript } from "@/lib/self-mastery/sources/timestamps";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { buildConcepts, type Concept, type LessonIdea } from "./build-concepts";
import { loadAllRankings, NO_RANKINGS } from "@/lib/self-mastery/ranking/store";
import { loadVerdicts } from "./matches";

type TypedClient = SupabaseClient<Database>;

/** Rows asked for at a time (a database answers with at most 1000), and the most lessons one map reads. */
export const PAGE_SIZE = 500;
export const MAX_LESSONS = 3000;

export interface ConceptLibrary {
  lessons: LessonIdea[];
  truncated: boolean;
}

export interface ConceptMap {
  concepts: Concept[];
  /** False when the table for saved matches is not in the database yet: the button to find matches is not offered. */
  matchingAvailable: boolean;
  /** Ready, visible books that have at least one lesson in the map. */
  bookCount: number;
  lessonCount: number;
  /** How many lessons have a stored vector (books processed since card F3, with an embeddings key). */
  withVector: number;
  /** True when the person has more lessons than one map reads. */
  truncated: boolean;
  /** The AI rankings couldn't be read: the map is placed by the lesson lists alone. */
  rankingsFailed?: boolean;
}

interface LessonRow {
  id: string;
  book_id: string;
  title: string;
  core_claim: string | null;
  mechanism: string | null;
  provenance_quote: string;
  page_ref: number | null;
  source_chunk_id?: string | null;
  rank: number;
  embedding: unknown;
  embedding_model: string | null;
}

/** A stored vector arrives as text ("[0.1,0.2]") or as a list; anything else counts as none. */
export function parseVector(raw: unknown): number[] | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return Array.isArray(value) && value.length > 0 && value.every((n) => typeof n === "number" && Number.isFinite(n)) ? (value as number[]) : null;
}

/**
 * The lessons of the person's concept map: their active, selected lessons of ready, visible books. The row rules already limit every row to the signed-in person;
 * `user_id` is asked for as well so a mistake in a row rule could never show someone else's idea here. Reading only; no AI call.
 */
export async function fetchConceptLibrary(client: TypedClient, userId: string): Promise<ConceptLibrary> {
  const books = await client.from("books").select("id, title").eq("user_id", userId).eq("status", "ready").is("deleted_at", null);
  if (books.error) throw books.error;
  const titles = new Map((books.data ?? []).map((b) => [b.id, b.title]));
  if (titles.size === 0) return { lessons: [], truncated: false };

  // vectors are big, and with one book there is nothing to compare
  const columns = `id, book_id, title, core_claim, mechanism, provenance_quote, page_ref, source_chunk_id, rank${titles.size > 1 ? ", embedding, embedding_model" : ""}`;
  const rows: LessonRow[] = [];
  let truncated = false;
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await client
      .from("lessons")
      .select(columns)
      .eq("user_id", userId)
      .eq("status", "active")
      .is("hidden_at", null) // a lesson the person hid ("Not useful") is not on the map
      .not("rank", "is", null)
      .in("book_id", [...titles.keys()])
      .order("rank", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (page.error) throw page.error;
    const got = (page.data ?? []) as unknown as LessonRow[];
    rows.push(...got);
    if (got.length < PAGE_SIZE) break;
    if (rows.length >= MAX_LESSONS) {
      truncated = true;
      break;
    }
  }

  const lessons: LessonIdea[] = rows.flatMap((r) => {
    const bookTitle = titles.get(r.book_id);
    if (bookTitle === undefined) return [];
    const vector = parseVector(r.embedding);
    return [
      {
        lessonId: r.id,
        bookId: r.book_id,
        bookTitle,
        title: r.title,
        claim: (r.core_claim ?? "").trim() || (r.mechanism ?? "").trim(),
        quote: r.provenance_quote,
        page: r.page_ref,
        ...(r.source_chunk_id ? { chunkId: r.source_chunk_id } : {}),
        rank: r.rank,
        vector,
        vectorModel: vector ? (r.embedding_model ?? null) : null,
      },
    ];
  });

  return { lessons, truncated };
}

/** Passage ids travel in the address of the request. */
const IDS_PER_READ = 100;

/** Adds when a quote is said, for lessons without a page whose passage is a transcript. If those passages can't be read, no time is shown: the map stands. */
async function withTimes(client: TypedClient, userId: string, lessons: LessonIdea[]): Promise<LessonIdea[]> {
  const ids = [...new Set(lessons.flatMap((l) => (l.page === null && l.chunkId ? [l.chunkId] : [])))];
  const text = new Map<string, string>();
  try {
    for (let from = 0; from < ids.length; from += IDS_PER_READ) {
      // only passages that hold something like "[2:05]" are sent back
      const { data, error } = await client.from("source_chunks").select("id, text").eq("user_id", userId).in("id", ids.slice(from, from + IDS_PER_READ)).like("text", "%[%:%]%");
      if (error) return lessons;
      for (const row of data ?? []) text.set(row.id, row.text);
    }
  } catch {
    return lessons;
  }
  return lessons.map((l) => (l.page === null && l.chunkId && text.has(l.chunkId) ? { ...l, time: placeInTranscript(text.get(l.chunkId)!, l.quote) } : l));
}

/** The person's concept map: their ideas, grouped, with the saved answers applied. */
export async function fetchConceptMap(client: TypedClient, userId: string): Promise<ConceptMap> {
  const { lessons, truncated } = await fetchConceptLibrary(client, userId);
  // a saved answer is always about two books, so with one book there is nothing to read
  const books = new Set(lessons.map((l) => l.bookId)).size;
  const { available, verdicts } = books > 1 ? await loadVerdicts(client, userId) : { available: true, verdicts: undefined };
  // the AI rankings only change which entries are core: without them the map still stands, and says so
  const ranks = lessons.length > 0 ? await loadAllRankings(client, userId).catch(() => null) : NO_RANKINGS;
  const { books: rankedBooks, tiers } = ranks ?? NO_RANKINGS;
  return {
    concepts: buildConcepts((await withTimes(client, userId, lessons)).map((l) => ({ ...l, tier: tiers.get(l.lessonId), rankedBook: rankedBooks.has(l.bookId) })), verdicts),
    ...(ranks === null ? { rankingsFailed: true } : {}),
    matchingAvailable: available,
    bookCount: books,
    lessonCount: lessons.length,
    withVector: lessons.filter((l) => l.vector).length,
    truncated,
  };
}
