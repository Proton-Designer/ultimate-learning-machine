import { LIFE_LESSONS_MARK } from "@/lib/self-mastery/life-lessons/shape";
import { TRAINING_MARK } from "@/lib/self-mastery/training/shape";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { freshen, type Group } from "./rules";
import type { Pushed } from "./push";
import { listGroups } from "./store";

type TypedClient = SupabaseClient<Database>;
export interface Shared {
  groups: Group[];
  /** The join code of the groups the person made; the database gives it to nobody else. */
  codes: Record<string, string>;
  /** The person's own ready books, which are the ones that can be shared. */
  books: { id: string; title: string }[];
  /** True when the person's own points and reading, which they show, couldn't be brought up to date. */
  pointsFailed: boolean;
  /** True when there may be more shared books than are shown. */
  cut: boolean;
}

/**
 * All of the screen. null: the database file isn't applied. First sends the person's own points and reading to the groups where they show them (`push`),
 * so what they see of themselves is now. Then a week, month or day that ended since a member's app last sent theirs counts nothing (`timezone`: the
 * viewer's). A failed read throws; a failed push only sets pointsFailed.
 */
export async function loadShared(client: TypedClient, userId: string, push: () => Promise<Pushed>, timezone: string, now: Date = new Date()): Promise<Shared | null> {
  const first = await listGroups(client, userId);
  if (!first.available) return null;
  let groups = first.groups;
  let cut = first.cut;
  const shown = groups.some((g) => g.members.some((m) => m.userId === userId && (m.showPoints || m.showReading)));
  let pointsFailed = false;
  if (shown) {
    try {
      if ((await push()) === "pushed") {
        const again = await listGroups(client, userId);
        if (again.available) ({ groups, cut } = again);
      }
    } catch {
      pointsFailed = true;
    }
  }
  groups = groups.map((g) => ({ ...g, members: g.members.map((m) => freshen(m, timezone, now)) }));
  const codes: Record<string, string> = {};
  for (const g of groups.filter((g) => g.isOwner)) {
    const { data, error } = await client.rpc("group_code", { p_group: g.id });
    if (error) throw error;
    if (data) codes[g.id] = data;
  }
  if (groups.length === 0) return { groups, codes, books: [], pointsFailed, cut };
  const books = await client.from("books").select("id, title, reader_source_url").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).order("title").order("id").limit(500);
  if (books.error) throw books.error;
  // "My life lessons" holds the person's own stories, a training track what they train privately: never offered for sharing (the database refuses the second too).
  const shareable = (books.data ?? []).filter((b) => b.reader_source_url !== LIFE_LESSONS_MARK && b.reader_source_url !== TRAINING_MARK).map((b) => ({ id: b.id, title: b.title }));
  return { groups, codes, books: shareable, pointsFailed, cut };
}
