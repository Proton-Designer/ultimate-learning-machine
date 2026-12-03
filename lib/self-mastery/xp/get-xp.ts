import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { xpOf, type Xp } from "./rule";
import { pointsByGoal, type BookXpRows, type GoalPoints } from "../goals/rule";
import { listGoals } from "../goals/store";

type TypedClient = SupabaseClient<Database>;
export const PAGE = 1000;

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

/** The person's own rows that points are worked out from. A failed read throws: it is never "no points". */
export async function loadXpRows(client: TypedClient, userId: string): Promise<BookXpRows> {
  const [reviews, recalls, ideas, promotions, verdicts, tests] = await Promise.all([
    everyRow<{ card_id: string; book_id: string; reviewed_at: string }>((from, to) => client.from("reviews").select("card_id, book_id, reviewed_at").eq("user_id", userId).gte("rating", 3).order("id").range(from, to)),
    everyRow<{ id: string; book_id: string; made_at: string }>((from, to) => client.from("book_recalls").select("id, book_id, made_at").eq("user_id", userId).order("id").range(from, to)),
    everyRow<{ recall_id: string; lesson_id: string }>((from, to) => client.from("book_recall_ideas").select("recall_id, lesson_id").eq("user_id", userId).eq("mark", "remembered").order("recall_id").order("lesson_id").range(from, to)),
    everyRow<{ id: string; lesson_id: string; lessons: { book_id: string } | { book_id: string }[] | null }>((from, to) => client.from("lesson_promotions").select("id, lesson_id, lessons(book_id)").eq("user_id", userId).order("id").range(from, to)),
    everyRow<{ promotion_id: string; verdict_at: string }>((from, to) => client.from("lesson_verdicts").select("promotion_id, verdict_at").eq("user_id", userId).eq("verdict", "adopted").order("id").range(from, to)),
    everyRow<{ book_id: string; finished_at: string | null }>((from, to) => client.from("book_tests").select("book_id, finished_at").eq("user_id", userId).eq("passed", true).order("id").range(from, to)),
  ]);
  const recallOf = new Map(recalls.map((r) => [r.id, r]));
  const promotionOf = new Map(promotions.map((p) => [p.id, { lessonId: p.lesson_id, bookId: (Array.isArray(p.lessons) ? p.lessons[0] : p.lessons)?.book_id ?? "" }]));
  return {
    recalls: reviews.map((r) => ({ cardId: r.card_id, bookId: r.book_id, at: r.reviewed_at })),
    remembered: ideas.flatMap((i) => (recallOf.has(i.recall_id) ? [{ lessonId: i.lesson_id, bookId: recallOf.get(i.recall_id)!.book_id, at: recallOf.get(i.recall_id)!.made_at }] : [])),
    applied: verdicts.flatMap((v) => (promotionOf.has(v.promotion_id) ? [{ ...promotionOf.get(v.promotion_id)!, at: v.verdict_at }] : [])),
    passed: tests.flatMap((t) => (t.finished_at ? [{ bookId: t.book_id, at: t.finished_at }] : [])),
  };
}

const getXpRows = cache(async (): Promise<{ rows: BookXpRows; timezone: string }> => {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return { rows: await loadXpRows(supabase, userId), timezone: profile?.timezone ?? "UTC" };
});

export const getXp = cache(async (): Promise<Xp> => {
  const { rows, timezone } = await getXpRows();
  return xpOf(rows, timezone);
});

/** Points per goal; null while goals aren't set up in the database. A failed read throws. */
export const getGoalPoints = cache(async (): Promise<GoalPoints[] | null> => {
  const { supabase, userId } = await requireUser();
  const { available, goals } = await listGoals(supabase, userId);
  if (!available) return null;
  if (goals.length === 0) return [];
  const { rows, timezone } = await getXpRows();
  return pointsByGoal(goals, rows, timezone);
});
