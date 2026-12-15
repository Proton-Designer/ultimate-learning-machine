import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { activityArgs, loadMyActivity } from "./activity";
import { isNotThereYet } from "./store";

type TypedClient = SupabaseClient<Database>;
export type Pushed = "pushed" | "skipped" | "off";

/**
 * Sends the person's own points and reading to the groups where they turned that on, and nowhere else (the database checks it again). Push only: nobody
 * ever reads another person's rows. Skipped when every such group got them less than `minGapMs` ago. "off": shown in no group. A failure throws.
 */
export async function pushActivity(client: TypedClient, userId: string, timezone: string, minGapMs: number, now: Date = new Date()): Promise<Pushed> {
  let rows: { show_points: boolean; show_reading?: boolean; activity_updated_at?: string | null }[];
  const full = await client.from("group_members").select("show_points, show_reading, activity_updated_at").eq("user_id", userId).limit(50);
  if (isNotThereYet(full.error)) {
    // the reading columns aren't added yet: points only, as before
    const old = await client.from("group_members").select("show_points").eq("user_id", userId).limit(50);
    if (old.error) throw old.error;
    rows = old.data ?? [];
  } else {
    if (full.error) throw full.error;
    rows = full.data ?? [];
  }
  const want = { points: rows.some((r) => r.show_points), reading: rows.some((r) => r.show_reading === true) };
  if (!want.points && !want.reading) return "off";
  const on = rows.filter((r) => r.show_points || r.show_reading);
  const recent = (r: (typeof on)[number]) => !!r.activity_updated_at && now.getTime() - Date.parse(r.activity_updated_at) < minGapMs;
  if (minGapMs > 0 && on.every(recent)) return "skipped";

  const activity = await loadMyActivity(client, userId, timezone, want, now);
  const { error } = await client.rpc("set_group_activity", activityArgs(activity, want));
  if (isNotThereYet(error)) {
    if (!want.points) return "skipped";
    const old = await client.rpc("refresh_group_points", { p_points: activity.total, p_points_week: activity.week });
    if (old.error) throw old.error;
    return "pushed";
  }
  if (error) throw error;
  return "pushed";
}
