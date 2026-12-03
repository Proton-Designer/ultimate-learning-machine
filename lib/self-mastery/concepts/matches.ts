import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { pairKey, type Verdict, type Verdicts } from "./verdicts";

type TypedClient = SupabaseClient<Database>;

/**
 * The saved answers "these two ideas are / are not the same" (table concept_matches, database file 20261203000100). Every read and write asks for the
 * person's own rows; the database holds the same rule and that both lessons are theirs.
 */

const PAGE = 500;
const MAX_ROWS = 20_000;

/** The database file is not applied yet (the app can be newer than the database): the map still works, matching says it is not set up. */
export function isTableMissing(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export async function loadVerdicts(client: TypedClient, userId: string): Promise<{ available: boolean; verdicts: Verdicts }> {
  const verdicts = new Map<string, Verdict>();
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await client
      .from("concept_matches")
      .select("lesson_a, lesson_b, same, decided_by")
      .eq("user_id", userId)
      .order("lesson_a", { ascending: true })
      .order("lesson_b", { ascending: true })
      .range(from, from + PAGE - 1);
    if (isTableMissing(error)) return { available: false, verdicts: new Map() };
    if (error) throw error;
    for (const r of data ?? []) verdicts.set(pairKey(r.lesson_a, r.lesson_b), { same: r.same, by: r.decided_by === "person" ? "person" : "ai" });
    if ((data ?? []).length < PAGE) break;
  }
  return { available: true, verdicts };
}

const ordered = (x: string, y: string) => (x < y ? { lesson_a: x, lesson_b: y } : { lesson_a: y, lesson_b: x });

/** The AI's answers. A pair that already has an answer (above all the person's) is left as it is. */
export async function saveAiVerdicts(client: TypedClient, userId: string, model: string | null, answers: readonly { a: string; b: string; same: boolean }[]): Promise<void> {
  if (answers.length === 0) return;
  const rows = answers.map((v) => ({ user_id: userId, ...ordered(v.a, v.b), same: v.same, decided_by: "ai", model }));
  const { error } = await client.from("concept_matches").upsert(rows, { onConflict: "user_id,lesson_a,lesson_b", ignoreDuplicates: true });
  if (error) throw error;
}

/** The person says "not the same": overrides any answer for these pairs. */
export async function savePersonSplit(client: TypedClient, userId: string, pairs: readonly (readonly [string, string])[]): Promise<void> {
  if (pairs.length === 0) return;
  const at = new Date().toISOString();
  const rows = pairs.map(([x, y]) => ({ user_id: userId, ...ordered(x, y), same: false, decided_by: "person", model: null, decided_at: at }));
  const { error } = await client.from("concept_matches").upsert(rows, { onConflict: "user_id,lesson_a,lesson_b" });
  if (error) throw error;
}
