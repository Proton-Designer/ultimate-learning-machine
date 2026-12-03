import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysToDateString, localDateString } from "@/lib/date-utils";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import type { Database } from "@/lib/supabase/database.types";
import { FEATURES, isFeature, type Feature } from "./features";

type TypedClient = SupabaseClient<Database>;

export const DAYS_SHOWN = 14;

export type CountResult = { ok: true } | { ok: false; message: string; bad: boolean };

export async function countOpen(client: TypedClient, timeZone: string, body: unknown, now: Date): Promise<CountResult> {
  const feature = (body as { feature?: unknown } | null)?.feature;
  if (!isFeature(feature)) return { ok: false, message: "That request isn't valid.", bad: true };
  const { error } = await client.rpc("count_feature_open", { p_feature: feature, p_day: localDateString(now, timeZone) });
  if (error) return { ok: false, message: "Not counted.", bad: false };
  return { ok: true };
}

export interface OpenedRow {
  feature: Feature;
  label: string;
  opens: number;
  days: number;
  last: string;
}
export type Opened = { status: "ok"; rows: OpenedRow[] } | { status: "not_set_up" | "failed" };

/** What the person opened in the last 14 days of their own calendar, today included; the most opened first. */
export async function loadOpened(client: TypedClient, userId: string, timeZone: string, now: Date): Promise<Opened> {
  const from = addDaysToDateString(localDateString(now, timeZone), -(DAYS_SHOWN - 1));
  // at most one row per feature and day, so one read holds them all
  const { data, error } = await client.from("feature_opens").select("feature, day, opens").eq("user_id", userId).gte("day", from).order("day", { ascending: true }).limit(1000);
  if (error) return { status: isTableMissing(error) ? "not_set_up" : "failed" };
  const by = new Map<Feature, OpenedRow>();
  for (const row of data ?? []) {
    if (!isFeature(row.feature)) continue;
    const had = by.get(row.feature) ?? { feature: row.feature, label: FEATURES[row.feature], opens: 0, days: 0, last: row.day };
    by.set(row.feature, { ...had, opens: had.opens + row.opens, days: had.days + 1, last: row.day > had.last ? row.day : had.last });
  }
  return { status: "ok", rows: [...by.values()].sort((a, b) => b.opens - a.opens || a.label.localeCompare(b.label)) };
}
