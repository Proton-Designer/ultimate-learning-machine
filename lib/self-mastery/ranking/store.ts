import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { isTier, type Tier } from "./rules";

type TypedClient = SupabaseClient<Database>;

/**
 * Reading and writing importance rankings (database file 20261203000700). Every read asks for the person's own rows; the database holds the same rule, and
 * that the book and the ideas are theirs. A failed read throws: it is never "not ranked".
 */

const PAGE = 1000;

export interface IdeaRank {
  tier: Tier;
  reason: string;
}
export type BookRanking = { available: false } | { available: true; rankedAt: string | null; ideas: number; lowered: number; byLesson: Map<string, IdeaRank> };

export async function loadBookRanking(client: TypedClient, userId: string, bookId: string): Promise<BookRanking> {
  const head = await client.from("book_rankings").select("ranked_at, ideas, lowered").eq("user_id", userId).eq("book_id", bookId).maybeSingle();
  if (isTableMissing(head.error)) return { available: false };
  if (head.error) throw head.error;
  const byLesson = new Map<string, IdeaRank>();
  if (head.data?.ranked_at) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client.from("lesson_importance").select("lesson_id, tier, reason").eq("user_id", userId).eq("book_id", bookId).order("lesson_id").range(from, from + PAGE - 1);
      if (error) throw error;
      for (const r of data ?? []) if (isTier(r.tier)) byLesson.set(r.lesson_id, { tier: r.tier, reason: r.reason });
      if ((data ?? []).length < PAGE) break;
    }
  }
  return { available: true, rankedAt: head.data?.ranked_at ?? null, ideas: head.data?.ideas ?? 0, lowered: head.data?.lowered ?? 0, byLesson };
}

export interface AllRankings {
  /** Books that have a saved ranking. */
  books: Set<string>;
  tiers: Map<string, Tier>;
}
export const NO_RANKINGS: AllRankings = { books: new Set(), tiers: new Map() };

/** Every ranking of the person. Without the database file there is none. */
export async function loadAllRankings(client: TypedClient, userId: string): Promise<AllRankings> {
  const books = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client.from("book_rankings").select("book_id").eq("user_id", userId).not("ranked_at", "is", null).order("book_id").range(from, from + PAGE - 1);
    if (isTableMissing(error)) return NO_RANKINGS;
    if (error) throw error;
    for (const r of data ?? []) books.add(r.book_id);
    if ((data ?? []).length < PAGE) break;
  }
  const tiers = new Map<string, Tier>();
  if (books.size === 0) return { books, tiers };
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client.from("lesson_importance").select("lesson_id, tier").eq("user_id", userId).order("lesson_id").range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data ?? []) if (isTier(r.tier)) tiers.set(r.lesson_id, r.tier);
    if ((data ?? []).length < PAGE) break;
  }
  return { books, tiers };
}

const missingFunction = (code: string | undefined) => code === "42883" || code === "PGRST202";

export async function claimRanking(client: TypedClient, bookId: string, claim: string): Promise<"claimed" | "busy" | "not_set_up" | "no_book"> {
  const { data, error } = await client.rpc("claim_ranking", { p_book_id: bookId, p_claim: claim });
  if (error) {
    if (missingFunction(error.code)) return "not_set_up";
    if (error.message.includes("book not available")) return "no_book";
    throw error;
  }
  return data as "claimed" | "busy";
}

export async function saveRanking(client: TypedClient, bookId: string, claim: string, rows: { lesson_id: string; tier: Tier; reason: string }[], lowered: number): Promise<"saved" | "lost" | "changed" | "no_book"> {
  const { data, error } = await client.rpc("save_ranking", { p_book_id: bookId, p_claim: claim, p_rows: rows, p_lowered: lowered });
  if (error) {
    if (error.message.includes("book not available")) return "no_book";
    throw error;
  }
  return data as "saved" | "lost" | "changed";
}

export async function releaseRanking(client: TypedClient, bookId: string, claim: string): Promise<void> {
  const { error } = await client.rpc("release_ranking", { p_book_id: bookId, p_claim: claim });
  if (error) throw error;
}
