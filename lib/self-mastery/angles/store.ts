import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { contentOf, isKind, shapeAngle, type Angle, type Kind } from "./kinds";

type TypedClient = SupabaseClient<Database>;

/** Saved angles (database file 20261203000800). Every call asks for the person's own rows; the database holds the same rule, and that a row's lesson is theirs. */

export type Saved = Partial<Record<Kind, Angle>>;
// at most four rows a lesson: one page of ids never reaches the service's row cap
const PAGE = 200;

export async function loadAngles(client: TypedClient, userId: string, lessonIds: readonly string[]): Promise<{ available: boolean; angles: Map<string, Saved> }> {
  const angles = new Map<string, Saved>();
  for (let from = 0; from < lessonIds.length; from += PAGE) {
    const { data, error } = await client.from("lesson_angles").select("lesson_id, kind, content").eq("user_id", userId).in("lesson_id", lessonIds.slice(from, from + PAGE));
    if (isTableMissing(error)) return { available: false, angles: new Map() };
    if (error) throw error;
    for (const row of data ?? []) {
      const angle = isKind(row.kind) ? shapeAngle(row.kind, row.content) : null;
      if (angle) angles.set(row.lesson_id, { ...angles.get(row.lesson_id), [angle.kind]: angle });
    }
  }
  return { available: true, angles };
}

export async function saveAngle(client: TypedClient, userId: string, lessonId: string, angle: Angle): Promise<void> {
  const row = { user_id: userId, lesson_id: lessonId, kind: angle.kind, content: contentOf(angle), made_at: new Date().toISOString() };
  const { error } = await client.from("lesson_angles").upsert(row, { onConflict: "user_id,lesson_id,kind" });
  if (error) throw error;
}

export async function removeAngle(client: TypedClient, userId: string, lessonId: string, kind: Kind): Promise<void> {
  const { error } = await client.from("lesson_angles").delete().eq("user_id", userId).eq("lesson_id", lessonId).eq("kind", kind);
  if (error) throw error;
}
