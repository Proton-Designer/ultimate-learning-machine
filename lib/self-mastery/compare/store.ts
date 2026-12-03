import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { isStance, type Comparison, type Stance } from "./rules";

type TypedClient = SupabaseClient<Database>;

/** Reading and writing "do the books agree?" (database file 20261203001000). The person's own rows only. A failed read throws: it is never "not compared". */

const PAGE = 1000;

export type Comparisons = { available: false } | { available: true; byAnchor: Map<string, Comparison> };

export async function loadComparisons(client: TypedClient, userId: string): Promise<Comparisons> {
  const heads: { anchor_id: string; stance: string | null; lesson_count: number | null; compared_at: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client.from("concept_comparisons").select("anchor_id, stance, lesson_count, compared_at").eq("user_id", userId).not("compared_at", "is", null).order("anchor_id").range(from, from + PAGE - 1);
    if (isTableMissing(error)) return { available: false };
    if (error) throw error;
    heads.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }
  const reasons = new Map<string, Map<string, string>>();
  for (let from = 0; heads.length > 0; from += PAGE) {
    const { data, error } = await client.from("comparison_reasons").select("anchor_id, lesson_id, reason").eq("user_id", userId).order("anchor_id").order("lesson_id").range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data ?? []) reasons.set(r.anchor_id, (reasons.get(r.anchor_id) ?? new Map()).set(r.lesson_id, r.reason));
    if ((data ?? []).length < PAGE) break;
  }
  const byAnchor = new Map<string, Comparison>();
  for (const h of heads) {
    const mine = reasons.get(h.anchor_id);
    if (mine && h.compared_at && h.lesson_count && isStance(h.stance)) byAnchor.set(h.anchor_id, { stance: h.stance, comparedAt: h.compared_at, lessons: h.lesson_count, reasons: mine });
  }
  return { available: true, byAnchor };
}

const missingFunction = (code: string | undefined) => code === "42883" || code === "PGRST202";

export async function claimComparison(client: TypedClient, anchor: string, claim: string): Promise<"claimed" | "busy" | "not_set_up" | "no_idea"> {
  const { data, error } = await client.rpc("claim_comparison", { p_anchor: anchor, p_claim: claim });
  if (error) {
    if (missingFunction(error.code)) return "not_set_up";
    if (error.message.includes("idea not available")) return "no_idea";
    throw error;
  }
  return data as "claimed" | "busy";
}

export async function saveComparison(client: TypedClient, anchor: string, claim: string, stance: Stance, rows: { lesson_id: string; reason: string }[]): Promise<"saved" | "lost" | "changed"> {
  const { data, error } = await client.rpc("save_comparison", { p_anchor: anchor, p_claim: claim, p_stance: stance, p_rows: rows });
  if (error) throw error;
  return data as "saved" | "lost" | "changed";
}

export async function releaseComparison(client: TypedClient, anchor: string, claim: string): Promise<void> {
  const { error } = await client.rpc("release_comparison", { p_anchor: anchor, p_claim: claim });
  if (error) throw error;
}
