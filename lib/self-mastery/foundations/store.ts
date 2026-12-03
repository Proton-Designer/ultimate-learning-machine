import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";

type TypedClient = SupabaseClient<Database>;

/**
 * Reading and writing which ideas build on which (database file 20261203001000). Every read asks for the person's own rows; the database holds the same
 * rule, and that the book and the ideas are theirs. A failed read throws: it is never "not looked for".
 */

const PAGE = 1000;

/** Lesson id -> the ids of the lessons it builds on. */
export type Needs = Map<string, string[]>;
export type BookFoundations = { available: false } | { available: true; foundAt: string | null; sent: Set<string>; dropped: number; needs: Needs };

async function readNeeds(client: TypedClient, userId: string, bookId: string | null): Promise<Needs | null> {
  const needs: Needs = new Map();
  for (let from = 0; ; from += PAGE) {
    let query = client.from("lesson_prerequisites").select("lesson_id, needs_id").eq("user_id", userId);
    if (bookId) query = query.eq("book_id", bookId);
    const { data, error } = await query.order("lesson_id").order("needs_id").range(from, from + PAGE - 1);
    if (isTableMissing(error)) return null;
    if (error) throw error;
    for (const r of data ?? []) needs.set(r.lesson_id, [...(needs.get(r.lesson_id) ?? []), r.needs_id]);
    if ((data ?? []).length < PAGE) return needs;
  }
}

export async function loadBookFoundations(client: TypedClient, userId: string, bookId: string): Promise<BookFoundations> {
  const head = await client.from("book_prerequisites").select("found_at, lesson_ids, dropped").eq("user_id", userId).eq("book_id", bookId).maybeSingle();
  if (isTableMissing(head.error)) return { available: false };
  if (head.error) throw head.error;
  if (!head.data?.found_at) return { available: true, foundAt: null, sent: new Set(), dropped: 0, needs: new Map() };
  const needs = await readNeeds(client, userId, bookId);
  if (!needs) return { available: false };
  return { available: true, foundAt: head.data.found_at, sent: new Set(head.data.lesson_ids), dropped: head.data.dropped, needs };
}

/** Every link of the person. Without the database file there is none. */
export async function loadAllNeeds(client: TypedClient, userId: string): Promise<Needs> {
  return (await readNeeds(client, userId, null)) ?? new Map();
}

const missingFunction = (code: string | undefined) => code === "42883" || code === "PGRST202";

export async function claimFoundations(client: TypedClient, bookId: string, claim: string): Promise<"claimed" | "busy" | "not_set_up" | "no_book"> {
  const { data, error } = await client.rpc("claim_prerequisites", { p_book_id: bookId, p_claim: claim });
  if (error) {
    if (missingFunction(error.code)) return "not_set_up";
    if (error.message.includes("book not available")) return "no_book";
    throw error;
  }
  return data as "claimed" | "busy";
}

export async function saveFoundations(client: TypedClient, bookId: string, claim: string, lessonIds: string[], links: { lesson_id: string; needs_id: string }[], dropped: number): Promise<"saved" | "lost" | "changed" | "no_book"> {
  const { data, error } = await client.rpc("save_prerequisites", { p_book_id: bookId, p_claim: claim, p_lessons: lessonIds, p_links: links, p_dropped: dropped });
  if (error) {
    if (error.message.includes("book not available")) return "no_book";
    throw error;
  }
  return data as "saved" | "lost" | "changed";
}

export async function releaseFoundations(client: TypedClient, bookId: string, claim: string): Promise<void> {
  const { error } = await client.rpc("release_prerequisites", { p_book_id: bookId, p_claim: claim });
  if (error) throw error;
}
