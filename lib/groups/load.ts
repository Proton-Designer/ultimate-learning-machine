import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { Group } from "./rules";
import { listGroups } from "./store";

type TypedClient = SupabaseClient<Database>;
export interface Shared {
  groups: Group[];
  /** The join code of the groups the person made; the database gives it to nobody else. */
  codes: Record<string, string>;
  /** The person's own ready books, which are the ones that can be shared. */
  books: { id: string; title: string }[];
  /** True when the person's own points, which they show, couldn't be brought up to date. */
  pointsFailed: boolean;
  /** True when there may be more shared books than are shown. */
  cut: boolean;
}

/** All of the screen. null: the database file isn't applied. Brings the person's own shown points up to date first. A failed read throws. */
export async function loadShared(client: TypedClient, userId: string, xp: () => Promise<{ total: number; week: number }>): Promise<Shared | null> {
  const first = await listGroups(client, userId);
  if (!first.available) return null;
  let groups = first.groups;
  let cut = first.cut;
  const shown = groups.flatMap((g) => g.members.filter((m) => m.userId === userId && m.showPoints));
  let pointsFailed = false;
  if (shown.length > 0) {
    try {
      const now = await xp();
      if (shown.some((m) => m.points !== now.total || m.week !== now.week)) {
        // only where they are still shown: turning them off in another tab meanwhile must not be undone
        const { error } = await client.rpc("refresh_group_points", { p_points: now.total, p_points_week: now.week });
        if (error) throw error;
        const again = await listGroups(client, userId);
        if (again.available) ({ groups, cut } = again);
      }
    } catch {
      pointsFailed = true;
    }
  }
  const codes: Record<string, string> = {};
  for (const g of groups.filter((g) => g.isOwner)) {
    const { data, error } = await client.rpc("group_code", { p_group: g.id });
    if (error) throw error;
    if (data) codes[g.id] = data;
  }
  if (groups.length === 0) return { groups, codes, books: [], pointsFailed, cut };
  const books = await client.from("books").select("id, title").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).order("title").order("id").limit(500);
  if (books.error) throw books.error;
  return { groups, codes, books: books.data ?? [], pointsFailed, cut };
}
