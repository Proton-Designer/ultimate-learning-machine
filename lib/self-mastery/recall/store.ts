import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { storable } from "@/lib/self-mastery/storable-text";
import { countMarks, isMark, type Counts, type Mark } from "./rules";

type TypedClient = SupabaseClient<Database>;

/**
 * Reading and writing free recalls (database file 20261203000600). Every call asks for the person's own rows; the database holds the same rule, and that
 * the book and the ideas are theirs. A failed read throws: it is never "none".
 */

const PAGE = 1000;
const IDS = 100;

export interface PastRecall {
  id: string;
  madeAt: string;
  counts: Counts;
}
export interface RecallBook {
  bookId: string;
  bookTitle: string;
  /** False while the database file is not applied. */
  available: boolean;
  /** How many ideas a recall made now would be compared against. Their titles are NOT read here. */
  ideas: number;
  past: PastRecall[];
}
export interface Idea {
  lessonId: string;
  title: string;
  claim: string | null;
  mark: Mark | null;
}
export interface Recall {
  id: string;
  bookId: string;
  written: string;
  madeAt: string;
  ideas: Idea[];
}

async function ownBook(client: TypedClient, userId: string, bookId: string): Promise<{ title: string } | null> {
  const { data, error } = await client.from("books").select("title").eq("id", bookId).eq("user_id", userId).eq("status", "ready").is("deleted_at", null).maybeSingle();
  if (error) throw error;
  return data;
}

async function marksOf(client: TypedClient, userId: string, recallIds: readonly string[]) {
  const all: { recall_id: string; lesson_id: string; mark: string | null }[] = [];
  for (let at = 0; at < recallIds.length; at += IDS) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client.from("book_recall_ideas").select("recall_id, lesson_id, mark").eq("user_id", userId).in("recall_id", recallIds.slice(at, at + IDS)).order("recall_id").order("lesson_id").range(from, from + PAGE - 1);
      if (error) throw error;
      all.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }
  }
  return all;
}

/** The newest recalls shown on the page. */
export const PAST_SHOWN = 50;

/** The person's own ready book that is not in the bin; null for any other. */
export async function loadRecallBook(client: TypedClient, userId: string, bookId: string): Promise<RecallBook | null> {
  const book = await ownBook(client, userId, bookId);
  if (!book) return null;
  const empty = { bookId, bookTitle: book.title, ideas: 0, past: [] };
  const recalls = await client.from("book_recalls").select("id, made_at").eq("user_id", userId).eq("book_id", bookId).order("made_at", { ascending: false }).order("id").limit(PAST_SHOWN);
  if (isTableMissing(recalls.error)) return { ...empty, available: false };
  if (recalls.error) throw recalls.error;
  const lessons = await client.from("lessons").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("book_id", bookId).eq("status", "active").is("hidden_at", null);
  if (lessons.error) throw lessons.error;
  const marks = await marksOf(client, userId, (recalls.data ?? []).map((r) => r.id));
  const past = (recalls.data ?? []).map((r) => ({ id: r.id, madeAt: r.made_at, counts: countMarks(marks.filter((m) => m.recall_id === r.id).map((m) => (isMark(m.mark) ? m.mark : null))) }));
  return { ...empty, available: true, ideas: lessons.count ?? 0, past };
}

/** One saved recall of this book with its ideas, in the order the book's page lists them; null when it is not this person's, or not of this book. */
export async function loadRecall(client: TypedClient, userId: string, bookId: string, recallId: string): Promise<Recall | null> {
  if (!(await ownBook(client, userId, bookId))) return null;
  const recall = await client.from("book_recalls").select("id, written, made_at").eq("user_id", userId).eq("book_id", bookId).eq("id", recallId).maybeSingle();
  if (recall.error) throw recall.error;
  if (!recall.data) return null;
  const marks = await marksOf(client, userId, [recallId]);
  const markOf = new Map(marks.map((m) => [m.lesson_id, isMark(m.mark) ? m.mark : null]));
  const lessons: { id: string; title: string; core_claim: string | null; rank: number | null }[] = [];
  const ids = [...markOf.keys()];
  for (let at = 0; at < ids.length; at += IDS) {
    const { data, error } = await client.from("lessons").select("id, title, core_claim, rank").eq("user_id", userId).eq("book_id", bookId).in("id", ids.slice(at, at + IDS));
    if (error) throw error;
    lessons.push(...(data ?? []));
  }
  const last = Number.MAX_SAFE_INTEGER;
  lessons.sort((a, b) => (a.rank ?? last) - (b.rank ?? last) || (a.id < b.id ? -1 : 1));
  return { id: recallId, bookId, written: recall.data.written, madeAt: recall.data.made_at, ideas: lessons.map((l) => ({ lessonId: l.id, title: l.title, claim: l.core_claim, mark: markOf.get(l.id) ?? null })) };
}

/** What a person wrote, as it can be saved: nothing the database refuses, one kind of line end. Never cut: a text over the limit is refused. */
export const asWritten = (text: string) => storable(text).replace(/\r\n?/g, "\n");

export type SaveOutcome = "saved" | "replaced" | "kept" | "not_set_up" | "no_book" | "no_ideas";

export async function saveRecall(client: TypedClient, bookId: string, recallId: string, written: string): Promise<SaveOutcome> {
  const { data, error } = await client.rpc("save_recall", { p_id: recallId, p_book_id: bookId, p_written: written });
  if (error) {
    // the function is missing: the database file is not applied
    if (error.code === "42883" || error.code === "PGRST202") return "not_set_up";
    if (error.message.includes("book not available")) return "no_book";
    if (error.message.includes("has no ideas")) return "no_ideas";
    throw error;
  }
  return data as "saved" | "replaced" | "kept";
}

/** Marks (or unmarks) one idea of one recall. Throws when no such row was changed: the screen never shows a mark that was not saved. */
export async function setMark(client: TypedClient, userId: string, recallId: string, lessonId: string, mark: Mark | null): Promise<void> {
  const { data, error } = await client.from("book_recall_ideas").update({ mark }).eq("user_id", userId).eq("recall_id", recallId).eq("lesson_id", lessonId).select("lesson_id");
  if (error) throw error;
  if ((data ?? []).length !== 1) throw new Error("setMark: no such idea in that recall");
}

/**
 * Accepting a suggestion marks an idea only while it has no mark: a mark saved meanwhile (another tab) is the person's own and stays.
 * Returns the mark the idea has afterwards. Throws when that isn't known to be a saved mark.
 */
export async function setMarkIfUnmarked(client: TypedClient, userId: string, recallId: string, lessonId: string, mark: Mark): Promise<Mark> {
  const written = await client.from("book_recall_ideas").update({ mark }).eq("user_id", userId).eq("recall_id", recallId).eq("lesson_id", lessonId).is("mark", null).select("lesson_id");
  if (written.error) throw written.error;
  if ((written.data ?? []).length === 1) return mark;
  const { data, error } = await client.from("book_recall_ideas").select("mark").eq("user_id", userId).eq("recall_id", recallId).eq("lesson_id", lessonId).maybeSingle();
  if (error) throw error;
  if (!data || !isMark(data.mark)) throw new Error("setMarkIfUnmarked: not saved");
  return data.mark;
}
