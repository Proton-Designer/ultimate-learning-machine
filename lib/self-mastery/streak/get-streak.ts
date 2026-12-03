import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { localDateString } from "@/lib/date-utils";
import { streakOf, type Streak } from "./rule";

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

/** When the person answered something from memory: a card (Review or feed), a final-test question, a written recall. Own rows only; a failed read throws. */
export async function loadAnswerTimes(client: TypedClient, userId: string): Promise<string[]> {
  const [reviews, tests, recalls] = await Promise.all([
    everyRow<{ reviewed_at: string }>((from, to) => client.from("reviews").select("reviewed_at").eq("user_id", userId).order("id").range(from, to)),
    everyRow<{ answered_at: string | null }>((from, to) => client.from("book_test_questions").select("answered_at").eq("user_id", userId).not("answered_at", "is", null).order("test_id").order("card_id").range(from, to)),
    everyRow<{ made_at: string }>((from, to) => client.from("book_recalls").select("made_at").eq("user_id", userId).order("id").range(from, to)),
  ]);
  return [...reviews.map((r) => r.reviewed_at), ...tests.flatMap((t) => (t.answered_at ? [t.answered_at] : [])), ...recalls.map((r) => r.made_at)];
}

/** Not cached: after an answer is saved the same request may ask again. */
export async function loadStreak(client: TypedClient, userId: string, timezone: string, now: Date = new Date()): Promise<Streak> {
  const times = await loadAnswerTimes(client, userId);
  return streakOf(times.map((t) => localDateString(new Date(t), timezone)), localDateString(now, timezone));
}

export const getStreak = cache(async (): Promise<Streak> => {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return loadStreak(supabase, userId, profile?.timezone ?? "UTC");
});
