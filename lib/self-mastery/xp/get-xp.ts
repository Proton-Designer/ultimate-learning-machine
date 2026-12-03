import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { xpOf, type Xp, type XpRows } from "./rule";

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
export async function loadXpRows(client: TypedClient, userId: string): Promise<XpRows> {
  const [reviews, recalls, ideas, promotions, verdicts, tests] = await Promise.all([
    everyRow<{ card_id: string; reviewed_at: string }>((from, to) => client.from("reviews").select("card_id, reviewed_at").eq("user_id", userId).gte("rating", 3).order("id").range(from, to)),
    everyRow<{ id: string; made_at: string }>((from, to) => client.from("book_recalls").select("id, made_at").eq("user_id", userId).order("id").range(from, to)),
    everyRow<{ recall_id: string; lesson_id: string }>((from, to) => client.from("book_recall_ideas").select("recall_id, lesson_id").eq("user_id", userId).eq("mark", "remembered").order("recall_id").order("lesson_id").range(from, to)),
    everyRow<{ id: string; lesson_id: string }>((from, to) => client.from("lesson_promotions").select("id, lesson_id").eq("user_id", userId).order("id").range(from, to)),
    everyRow<{ promotion_id: string; verdict_at: string }>((from, to) => client.from("lesson_verdicts").select("promotion_id, verdict_at").eq("user_id", userId).eq("verdict", "adopted").order("id").range(from, to)),
    everyRow<{ book_id: string; finished_at: string | null }>((from, to) => client.from("book_tests").select("book_id, finished_at").eq("user_id", userId).eq("passed", true).order("id").range(from, to)),
  ]);
  const madeAt = new Map(recalls.map((r) => [r.id, r.made_at]));
  const lessonOf = new Map(promotions.map((p) => [p.id, p.lesson_id]));
  return {
    recalls: reviews.map((r) => ({ cardId: r.card_id, at: r.reviewed_at })),
    remembered: ideas.flatMap((i) => (madeAt.has(i.recall_id) ? [{ lessonId: i.lesson_id, at: madeAt.get(i.recall_id)! }] : [])),
    applied: verdicts.flatMap((v) => (lessonOf.has(v.promotion_id) ? [{ lessonId: lessonOf.get(v.promotion_id)!, at: v.verdict_at }] : [])),
    passed: tests.flatMap((t) => (t.finished_at ? [{ bookId: t.book_id, at: t.finished_at }] : [])),
  };
}

export const getXp = cache(async (): Promise<Xp> => {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return xpOf(await loadXpRows(supabase, userId), profile?.timezone ?? "UTC");
});
