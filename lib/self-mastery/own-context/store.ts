import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { EMPTY_ABOUT, isEmptyAbout, type AboutYou } from "./fields";

type TypedClient = SupabaseClient<Database>;

/**
 * Reading and writing "About you" and the saved examples (database file 20261203000200). Every call asks for the person's own rows; the database holds
 * the same rule, and that an example's lesson is theirs.
 */

/** The database file is not applied yet (the app can be newer than the database): the feature is not offered, everything else works. */
export function isTableMissing(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export type AboutState = { available: false } | { available: true; about: AboutYou };

export async function loadAbout(client: TypedClient, userId: string): Promise<AboutState> {
  const { data, error } = await client.from("user_context").select("role, businesses, goals").eq("user_id", userId).maybeSingle();
  if (isTableMissing(error)) return { available: false };
  if (error) throw error;
  return { available: true, about: data ? { role: data.role, businesses: data.businesses, goals: data.goals } : { ...EMPTY_ABOUT } };
}

/** All three empty means "forget it": the row goes. */
export async function saveAbout(client: TypedClient, userId: string, about: AboutYou): Promise<void> {
  const { error } = isEmptyAbout(about)
    ? await client.from("user_context").delete().eq("user_id", userId)
    : await client.from("user_context").upsert({ user_id: userId, ...about, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw error;
}

/** The saved examples of these lessons (a book has far fewer than the 200 asked for at once). */
export async function loadExamples(client: TypedClient, userId: string, lessonIds: readonly string[]): Promise<{ available: boolean; examples: Map<string, string> }> {
  const examples = new Map<string, string>();
  for (let from = 0; from < lessonIds.length; from += 200) {
    const { data, error } = await client.from("lesson_examples").select("lesson_id, example").eq("user_id", userId).in("lesson_id", lessonIds.slice(from, from + 200));
    if (isTableMissing(error)) return { available: false, examples: new Map() };
    if (error) throw error;
    for (const row of data ?? []) examples.set(row.lesson_id, row.example);
  }
  return { available: true, examples };
}

export async function saveExample(client: TypedClient, userId: string, lessonId: string, example: string): Promise<void> {
  const { error } = await client.from("lesson_examples").upsert({ user_id: userId, lesson_id: lessonId, example, made_at: new Date().toISOString() }, { onConflict: "user_id,lesson_id" });
  if (error) throw error;
}

export async function removeExample(client: TypedClient, userId: string, lessonId: string): Promise<void> {
  const { error } = await client.from("lesson_examples").delete().eq("user_id", userId).eq("lesson_id", lessonId);
  if (error) throw error;
}
