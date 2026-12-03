import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { isVerdict, type PairVerdict } from "./rules";

type TypedClient = SupabaseClient<Database>;

/** Reading and writing "agree or clash across books" (database file 20261203001700). The person's own rows only. A failed read throws: it is never "none yet". */

const PAGE = 1000;

export interface SavedPair {
  a: string;
  b: string;
  verdict: PairVerdict;
  reasonA: string;
  reasonB: string;
  printA: string;
  printB: string;
  comparedAt: string;
}

export type SavedPairs = { available: false } | { available: true; pairs: SavedPair[] };

export async function loadPairs(client: TypedClient, userId: string): Promise<SavedPairs> {
  const pairs: SavedPair[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from("pair_comparisons")
      .select("lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b, compared_at")
      .eq("user_id", userId)
      .order("compared_at", { ascending: false })
      .order("lesson_a")
      .order("lesson_b")
      .range(from, from + PAGE - 1);
    if (isTableMissing(error)) return { available: false };
    if (error) throw error;
    for (const r of data ?? [])
      if (isVerdict(r.verdict)) pairs.push({ a: r.lesson_a, b: r.lesson_b, verdict: r.verdict, reasonA: r.reason_a, reasonB: r.reason_b, printA: r.print_a, printB: r.print_b, comparedAt: r.compared_at });
    if ((data ?? []).length < PAGE) break;
  }
  return { available: true, pairs };
}

const missingFunction = (code: string | undefined) => code === "42883" || code === "PGRST202";

export async function claimSearch(client: TypedClient, claim: string): Promise<"claimed" | "busy" | "not_set_up"> {
  const { data, error } = await client.rpc("claim_pair_search", { p_claim: claim });
  if (error) {
    if (missingFunction(error.code)) return "not_set_up";
    throw error;
  }
  return data as "claimed" | "busy";
}

export interface PairRow {
  lesson_a: string;
  lesson_b: string;
  verdict: PairVerdict;
  reason_a: string;
  reason_b: string;
  print_a: string;
  print_b: string;
}

export async function savePairs(client: TypedClient, claim: string, rows: PairRow[]): Promise<"saved" | "lost" | "changed"> {
  const { data, error } = await client.rpc("save_pair_comparisons", { p_claim: claim, p_rows: rows as never });
  if (error) throw error;
  return data as "saved" | "lost" | "changed";
}

export async function releaseSearch(client: TypedClient, claim: string): Promise<void> {
  const { error } = await client.rpc("release_pair_search", { p_claim: claim });
  if (error) throw error;
}
