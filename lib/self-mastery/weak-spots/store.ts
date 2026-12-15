import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { byNeed, judge, MISS_RATING, MISSES_TO_LIST, type Answer, type Verdict } from "./rule";

type TypedClient = SupabaseClient<Database>;

/**
 * The person's weak spots (card F10), worked out from their saved answers: no table of its own and no AI. Every read asks for the person's own rows (the
 * row rules hold the same) and reads many cards at once, never one per card. A failed read throws: it is never "no weak spots".
 */

export interface WeakSpot extends Verdict {
  lessonId: string;
  title: string;
  bookId: string;
  bookTitle: string;
}

export const PAGE = 1000;
export const IDS = 100;

const chunks = <T>(all: readonly T[], size = IDS): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));

type Paged<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>;
async function everyRow<T>(read: Paged<T>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return all;
  }
}
async function inChunks<T>(ids: readonly string[], read: (some: string[], from: number, to: number) => ReturnType<Paged<T>>): Promise<T[]> {
  const all: T[] = [];
  for (const some of chunks(ids)) all.push(...(await everyRow<T>((from, to) => read(some, from, to))));
  return all;
}

export async function loadWeakSpots(client: TypedClient, userId: string, timezone: string): Promise<WeakSpot[]> {
  // 1. every miss: only an idea with a miss can be listed
  const misses = await everyRow<{ card_id: string; confidence: string | null }>((from, to) =>
    client.from("reviews").select("card_id, confidence").eq("user_id", userId).eq("rating", MISS_RATING).order("reviewed_at", { ascending: false }).order("id").range(from, to),
  );
  if (misses.length === 0) return [];
  const missed = await inChunks<{ id: string; lesson_id: string }>([...new Set(misses.map((m) => m.card_id))], (some, from, to) =>
    client.from("cards").select("id, lesson_id").eq("user_id", userId).is("suspended_at", null).in("id", some).order("id").range(from, to),
  );
  const lessonOf = new Map(missed.map((c) => [c.id, c.lesson_id]));
  const seen = new Map<string, { count: number; sure: boolean }>();
  for (const m of misses) {
    const lesson = lessonOf.get(m.card_id);
    if (!lesson) continue;
    const s = seen.get(lesson) ?? { count: 0, sure: false };
    seen.set(lesson, { count: s.count + 1, sure: s.sure || m.confidence === "sure" });
  }
  const maybe = [...seen].filter(([, s]) => s.count >= MISSES_TO_LIST || s.sure).map(([id]) => id);

  // 2. only active ideas the person has not hidden ("Not useful"), of ready books that are not in the bin
  const lessons = await inChunks<{ id: string; title: string; book_id: string }>(maybe, (some, from, to) =>
    client.from("lessons").select("id, title, book_id").eq("user_id", userId).eq("status", "active").is("hidden_at", null).in("id", some).order("id").range(from, to),
  );
  const books = await inChunks<{ id: string; title: string }>([...new Set(lessons.map((l) => l.book_id))], (some, from, to) =>
    client.from("books").select("id, title").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).in("id", some).order("id").range(from, to),
  );
  const bookTitle = new Map(books.map((b) => [b.id, b.title]));
  const shown = lessons.filter((l) => bookTitle.has(l.book_id));

  // 3. all answers on those ideas' cards that are not paused
  const cards = await inChunks<{ id: string; lesson_id: string }>(shown.map((l) => l.id), (some, from, to) =>
    client.from("cards").select("id, lesson_id").eq("user_id", userId).is("suspended_at", null).in("lesson_id", some).order("id").range(from, to),
  );
  const ideaOf = new Map(cards.map((c) => [c.id, c.lesson_id]));
  const rows = await inChunks<{ card_id: string; rating: number; confidence: string | null; reviewed_at: string }>(cards.map((c) => c.id), (some, from, to) =>
    client.from("reviews").select("card_id, rating, confidence, reviewed_at").eq("user_id", userId).in("card_id", some).order("reviewed_at", { ascending: false }).order("id").range(from, to),
  );
  const answers = new Map<string, Answer[]>();
  for (const r of rows) {
    const idea = ideaOf.get(r.card_id)!;
    const list = answers.get(idea) ?? [];
    list.push({ cardId: r.card_id, rating: r.rating, sure: r.confidence === "sure", at: r.reviewed_at });
    answers.set(idea, list);
  }

  return shown
    .flatMap((l) => {
      const verdict = judge(answers.get(l.id) ?? [], timezone);
      return verdict ? [{ ...verdict, lessonId: l.id, title: l.title, bookId: l.book_id, bookTitle: bookTitle.get(l.book_id)! }] : [];
    })
    .sort((a, b) => byNeed(a, b) || (a.lessonId < b.lessonId ? -1 : 1));
}
