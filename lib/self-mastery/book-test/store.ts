import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";
import { GOT_IT_RATING, questionsFor } from "./rules";

type TypedClient = SupabaseClient<Database>;

/** Reading a book's final test (database file 20261203000400). Everything is the caller's own: the database's row rules hold it, and every read asks for it. */

export interface MissedIdea {
  lessonId: string;
  title: string;
}

export type BookTestState =
  /** The database file is not applied yet: the test is not offered. */
  | { kind: "not_set_up" }
  /** Not the person's own ready book out of the bin. */
  | { kind: "none" }
  | { kind: "mastered"; at: string }
  | { kind: "open"; testId: string }
  /** `toGo`: how many more ideas have to be learned before another try can start; absent when enough are learned now. */
  | { kind: "waiting"; retryAt: string; missed: MissedIdea[]; toGo?: number }
  | { kind: "too_few"; ideas: number }
  | { kind: "locked"; ideas: number; learned: number; needed: number; missed: MissedIdea[] }
  | { kind: "ready"; questions: number; missed: MissedIdea[] };

/** The database function or table does not exist: the app can be newer than the database. */
export function isNotSetUp(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "42883" || error?.code === "PGRST202" || error?.code === "PGRST205";
}

const Overview = z.object({
  ideas: z.number(),
  learned: z.number(),
  needed: z.number(),
  open_test: z.string().nullable(),
  mastered_at: z.string().nullable(),
  failed_test: z.string().nullable(),
  retry_at: z.string().nullable(),
});

/** What is still missing before a test can start, said only when something is. */
function stillToLearn(o: { learned: number; needed: number }): { toGo?: number } {
  return o.learned < o.needed ? { toGo: o.needed - o.learned } : {};
}

/** The ideas rated Again or Hard in one test, in the order they were asked; only ideas the book still shows. */
export async function loadMissed(client: TypedClient, userId: string, testId: string): Promise<MissedIdea[]> {
  const questions = await client.from("book_test_questions").select("lesson_id, rating, position").eq("test_id", testId).eq("user_id", userId).lt("rating", GOT_IT_RATING).order("position", { ascending: true });
  if (questions.error) throw questions.error;
  const ids = (questions.data ?? []).map((q) => q.lesson_id);
  if (ids.length === 0) return [];
  const lessons = await client.from("lessons").select("id, title").eq("user_id", userId).eq("status", "active").is("hidden_at", null).in("id", ids);
  if (lessons.error) throw lessons.error;
  const titles = new Map((lessons.data ?? []).map((l) => [l.id, l.title]));
  return ids.flatMap((id) => (titles.has(id) ? [{ lessonId: id, title: titles.get(id)! }] : []));
}

export async function loadBookTestState(client: TypedClient, userId: string, bookId: string): Promise<BookTestState> {
  const { data, error } = await client.rpc("book_test_overview", { p_book_id: bookId });
  if (isNotSetUp(error)) return { kind: "not_set_up" };
  if (error) throw error;
  if (data === null) return { kind: "none" };
  const o = Overview.parse(data);
  if (o.mastered_at) return { kind: "mastered", at: o.mastered_at };
  if (o.open_test) return { kind: "open", testId: o.open_test };
  const missed = o.failed_test ? await loadMissed(client, userId, o.failed_test) : [];
  if (o.retry_at) return { kind: "waiting", retryAt: o.retry_at, missed, ...stillToLearn(o) };
  if (o.ideas < o.needed) return { kind: "too_few", ideas: o.ideas };
  if (o.learned < o.needed) return { kind: "locked", ideas: o.ideas, learned: o.learned, needed: o.needed, missed };
  return { kind: "ready", questions: questionsFor(o.learned), missed };
}

export interface TestQuestion {
  cardId: string;
  prompt: string;
  type: Database["public"]["Enums"]["prompt_type"];
}

export type TestPage =
  | { kind: "not_set_up" }
  /** Nothing has been started for this book. */
  | { kind: "no_test" }
  /** The questions still to answer, in order. Their answers are NOT here: each is fetched only when the person asks to see it. */
  | { kind: "running"; testId: string; total: number; answered: number; questions: TestQuestion[] }
  | { kind: "result"; passed: boolean; total: number; right: number; finishedAt: string; missed: MissedIdea[]; toGo?: number };

/** The book's newest test, for the test screen. Null for a book that is not the person's own ready book out of the bin. */
export async function loadTestPage(client: TypedClient, userId: string, bookId: string): Promise<TestPage | null> {
  const book = await client.from("books").select("id").eq("id", bookId).eq("user_id", userId).eq("status", "ready").is("deleted_at", null).maybeSingle();
  if (book.error) throw book.error;
  if (!book.data) return null;

  const latest = await client.from("book_tests").select("id, finished_at, passed").eq("book_id", bookId).eq("user_id", userId).order("started_at", { ascending: false }).limit(1);
  if (isNotSetUp(latest.error)) return { kind: "not_set_up" };
  if (latest.error) throw latest.error;
  const test = latest.data?.[0];
  if (!test) return { kind: "no_test" };

  const asked = await client.from("book_test_questions").select("card_id, position, rating").eq("test_id", test.id).eq("user_id", userId).order("position", { ascending: true });
  if (asked.error) throw asked.error;
  const rows = asked.data ?? [];

  if (test.finished_at) {
    // after a fail another try needs enough ideas learned, not only the wait: say how many are missing
    let missing: { toGo?: number } = {};
    if (test.passed !== true) {
      const overview = await client.rpc("book_test_overview", { p_book_id: bookId });
      if (overview.error) throw overview.error;
      if (overview.data !== null) missing = stillToLearn(Overview.parse(overview.data));
    }
    return {
      ...missing,
      kind: "result",
      passed: test.passed === true,
      total: rows.length,
      right: rows.filter((r) => (r.rating ?? 0) >= GOT_IT_RATING).length,
      finishedAt: test.finished_at,
      missed: await loadMissed(client, userId, test.id),
    };
  }
  const open = rows.filter((r) => r.rating === null);
  if (open.length === 0) return { kind: "no_test" };
  const cards = await client.from("cards").select("id, prompt, prompt_type").eq("user_id", userId).in("id", open.map((r) => r.card_id));
  if (cards.error) throw cards.error;
  const byId = new Map((cards.data ?? []).map((c) => [c.id, c]));
  const questions = open.flatMap((r) => {
    const c = byId.get(r.card_id);
    return c ? [{ cardId: c.id, prompt: c.prompt, type: c.prompt_type }] : [];
  });
  return { kind: "running", testId: test.id, total: rows.length, answered: rows.length - open.length, questions };
}

/** The person's mastered books among these, with the date. Empty when it cannot be known (no database file yet). */
export async function loadMasteredBooks(client: TypedClient, userId: string, bookIds: readonly string[]): Promise<Map<string, string>> {
  const mastered = new Map<string, string>();
  for (let from = 0; from < bookIds.length; from += 200) {
    const { data, error } = await client.from("book_tests").select("book_id, finished_at").eq("user_id", userId).eq("passed", true).in("book_id", bookIds.slice(from, from + 200));
    if (isNotSetUp(error)) return new Map();
    if (error) throw error;
    for (const row of data ?? []) {
      const at = row.finished_at!;
      if (!mastered.has(row.book_id) || at < mastered.get(row.book_id)!) mastered.set(row.book_id, at);
    }
  }
  return mastered;
}
