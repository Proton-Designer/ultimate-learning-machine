import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import type { Group, GroupMember } from "./rules";

type TypedClient = SupabaseClient<Database>;

/**
 * Shared library (card F24, database file 20261203001200). The row rules decide what is read: the rows of the person's own groups. Everything is written
 * through the database's functions, which take WHO from the session. A failed read throws: it is never "no groups".
 */

export type Groups = { available: false } | { available: true; groups: Group[]; cut: boolean };
const COPIES = 1000;

const ideasOf = (value: unknown): { title: string; claim: string }[] =>
  Array.isArray(value) ? value.flatMap((v) => (v && typeof v.title === "string" ? [{ title: v.title, claim: typeof v.claim === "string" ? v.claim : "" }] : [])) : [];

/** The database's answer for a column or a function that isn't there yet (docs/sql-drafts/d-groups.sql not applied). */
export function isNotThereYet(error: { code?: string } | null): boolean {
  return error?.code === "42703" || error?.code === "PGRST204" || error?.code === "42883" || error?.code === "PGRST202";
}

const MEMBER_COLUMNS = "group_id, user_id, shown_name, show_points, points, points_week, points_month, show_reading, reading_title, reading_pct, words_today, activity_updated_at";
const OLD_MEMBER_COLUMNS = "group_id, user_id, shown_name, show_points, points, points_week";
type MemberRow = {
  group_id: string;
  user_id: string;
  shown_name: string;
  show_points: boolean;
  points: number | null;
  points_week: number | null;
  points_month?: number | null;
  show_reading?: boolean;
  reading_title?: string | null;
  reading_pct?: number | null;
  words_today?: number | null;
  activity_updated_at?: string | null;
};

const memberOf = (m: MemberRow): GroupMember => ({
  userId: m.user_id,
  name: m.shown_name,
  showPoints: m.show_points,
  points: m.points,
  week: m.points_week,
  month: m.points_month ?? null,
  showReading: m.show_reading ?? false,
  // nothing sent yet (a member who just turned it on and hasn't opened the app since): no row in "Reading now"
  reading: m.show_reading && (m.reading_title != null || m.words_today != null) ? { title: m.reading_title ?? null, pct: m.reading_pct ?? null, wordsToday: m.words_today ?? 0 } : null,
  updatedAt: m.activity_updated_at ?? null,
});

async function readMembers(client: TypedClient, ids: string[]): Promise<MemberRow[]> {
  const read = (columns: string) => client.from("group_members").select(columns).in("group_id", ids).order("joined_at").order("user_id").limit(1000);
  let members = await read(MEMBER_COLUMNS);
  // before the reading columns are added, the screen still works with points only
  if (isNotThereYet(members.error)) members = await read(OLD_MEMBER_COLUMNS);
  if (members.error) throw members.error;
  return (members.data ?? []) as unknown as MemberRow[];
}

export async function listGroups(client: TypedClient, userId: string): Promise<Groups> {
  const groups = await client.from("study_groups").select("id, owner_id, name, made_at").order("made_at").order("id").limit(50);
  if (isTableMissing(groups.error)) return { available: false };
  if (groups.error) throw groups.error;
  const ids = (groups.data ?? []).map((g) => g.id);
  if (ids.length === 0) return { available: true, groups: [], cut: false };
  const [members, books] = await Promise.all([
    readMembers(client, ids),
    client.from("group_books").select("group_id, user_id, book_id, title, ideas, shared_at").in("group_id", ids).order("shared_at", { ascending: false }).order("book_id").order("user_id").limit(COPIES),
  ]);
  if (books.error) throw books.error;
  return {
    available: true,
    cut: (books.data ?? []).length === COPIES,
    groups: (groups.data ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      isOwner: g.owner_id === userId,
      members: members.filter((m) => m.group_id === g.id).map(memberOf),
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
