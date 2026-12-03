import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import type { Group } from "./rules";

type TypedClient = SupabaseClient<Database>;

/**
 * Shared library (card F24, database file 20261203001200). The row rules decide what is read: the rows of the person's own groups. Everything is written
 * through the database's functions, which take WHO from the session. A failed read throws: it is never "no groups".
 */

export type Groups = { available: false } | { available: true; groups: Group[]; cut: boolean };
const COPIES = 1000;

const ideasOf = (value: unknown): { title: string; claim: string }[] =>
  Array.isArray(value) ? value.flatMap((v) => (v && typeof v.title === "string" ? [{ title: v.title, claim: typeof v.claim === "string" ? v.claim : "" }] : [])) : [];

export async function listGroups(client: TypedClient, userId: string): Promise<Groups> {
  const groups = await client.from("study_groups").select("id, owner_id, name, made_at").order("made_at").order("id").limit(50);
  if (isTableMissing(groups.error)) return { available: false };
  if (groups.error) throw groups.error;
  const ids = (groups.data ?? []).map((g) => g.id);
  if (ids.length === 0) return { available: true, groups: [], cut: false };
  const [members, books] = await Promise.all([
    client.from("group_members").select("group_id, user_id, shown_name, show_points, points, points_week").in("group_id", ids).order("joined_at").order("user_id").limit(1000),
    client.from("group_books").select("group_id, user_id, book_id, title, ideas, shared_at").in("group_id", ids).order("shared_at", { ascending: false }).order("book_id").order("user_id").limit(COPIES),
  ]);
  if (members.error) throw members.error;
  if (books.error) throw books.error;
  return {
    available: true,
    cut: (books.data ?? []).length === COPIES,
    groups: (groups.data ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      isOwner: g.owner_id === userId,
      members: (members.data ?? []).filter((m) => m.group_id === g.id).map((m) => ({ userId: m.user_id, name: m.shown_name, showPoints: m.show_points, points: m.points, week: m.points_week })),
      books: (books.data ?? []).filter((b) => b.group_id === g.id).map((b) => ({ userId: b.user_id, bookId: b.book_id, title: b.title, ideas: ideasOf(b.ideas), sharedAt: b.shared_at })),
    })),
  };
}

export type GroupFailure = "too_many_groups" | "too_many_tries" | "full" | "too_many_books" | "no_ideas" | "not_allowed" | "failed";
const SAID: [string, GroupFailure][] = [
  ["too many groups", "too_many_groups"],
  ["too many tries", "too_many_tries"],
  ["group is full", "full"],
  ["too many books", "too_many_books"],
  ["has no ideas", "no_ideas"],
];
/** What a refused call means; never the database's own words. */
export function failureOf(error: { code?: string; message?: string }): GroupFailure {
  for (const [words, failure] of SAID) if (error.message?.includes(words)) return failure;
  return error.code === "42501" ? "not_allowed" : "failed";
}
