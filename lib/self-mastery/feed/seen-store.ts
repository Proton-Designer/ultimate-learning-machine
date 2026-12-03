// Which ideas a person moved on from in the swipe feed (file 20261203001500).
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

const PAGE = 1000;
const LOOKED_AT = 10_000;
export const SEEN_PER_CALL = 50;

/** Lesson id -> when it was last moved on from. `available` is false when the table isn't there or couldn't be read: the feed then does without. */
export async function loadSeen(client: TypedClient, userId: string): Promise<{ available: boolean; seen: Map<string, string> }> {
  const seen = new Map<string, string>();
  try {
    for (let from = 0; from < LOOKED_AT; from += PAGE) {
      const { data, error } = await client.from("feed_seen").select("lesson_id, seen_at").eq("user_id", userId).order("lesson_id", { ascending: true }).range(from, from + PAGE - 1);
      if (error) {
        if (!isTableMissing(error)) console.error("feed: the seen ideas couldn't be read", error.code);
        return { available: false, seen: new Map() };
      }
      for (const row of data ?? []) seen.set(row.lesson_id, row.seen_at);
      if ((data ?? []).length < PAGE) break;
    }
  } catch {
    return { available: false, seen: new Map() };
  }
  return { available: true, seen };
}

const Body = z.object({ lessons: z.array(z.string().uuid()).min(1).max(SEEN_PER_CALL) });

export type SaveSeenResult = { ok: true } | { ok: false; message: string; bad: boolean };

export async function saveSeen(client: TypedClient, body: unknown): Promise<SaveSeenResult> {
  const parsed = Body.safeParse(body);
  if (!parsed.success) return { ok: false, message: "That request isn't valid.", bad: true };
  const { error } = await client.rpc("note_feed_seen", { p_lessons: parsed.data.lessons });
  if (error) return { ok: false, message: "Not saved.", bad: false };
  return { ok: true };
}
