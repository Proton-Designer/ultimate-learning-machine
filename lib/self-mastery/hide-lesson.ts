import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

/**
 * "Not useful": hiding a lesson hides it AND its cards everywhere (feed, review queue, weak spots, concept map, final test). Nothing is deleted:
 * cards, their states and the review history stay, so Restore brings everything back as it was. Database: lessons.hidden_at (docs/sql-drafts/a-hide-lessons.sql).
 *
 *   hidden / shown  the lesson is now hidden / shown (also when it already was: a second press, a second tab)
 *   gone            not one of this person's lessons
 *   failed          the database did not answer as expected
 */
export type HideResult = { status: "hidden" | "shown"; bookId: string } | { status: "gone" } | { status: "failed" };

/**
 * Sets or clears lessons.hidden_at on ONE of the person's own lessons. The row rule (lessons_own_row) already limits the update to the signed-in person;
 * `user_id` is asked for as well so a mistake in a row rule could never hide someone else's lesson. Never throws.
 */
export async function setLessonHidden(client: TypedClient, userId: string, lessonId: string, hidden: boolean, now: Date = new Date()): Promise<HideResult> {
  try {
    const { data, error } = await client
      .from("lessons")
      .update({ hidden_at: hidden ? now.toISOString() : null })
      .eq("id", lessonId)
      .eq("user_id", userId)
      .select("id, book_id");
    if (error) {
      console.error("[hide lesson] the update failed", error);
      return { status: "failed" };
    }
    const row = (data ?? [])[0];
    if (!row) return { status: "gone" };
    return { status: hidden ? "hidden" : "shown", bookId: row.book_id };
  } catch (e) {
    console.error("[hide lesson] the update threw", e);
    return { status: "failed" };
  }
}
