import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

/**
 * "Delete for good": unlike Hide (lib/self-mastery/hide-lesson.ts), these REMOVE the row. Every table that points at a lesson or a card
 * is ON DELETE CASCADE (palace spots: SET NULL), so a lesson takes its cards, their states and review history with it, and a card takes
 * its state and reviews. There is no undo; the screens ask first.
 *
 *   deleted   the row is gone now
 *   gone      not one of this person's lessons / cards (or already deleted: a second press, a second tab)
 *   failed    the database did not answer as expected
 */
export type DeleteLessonResult = { status: "deleted"; bookId: string } | { status: "gone" } | { status: "failed" };
export type DeleteCardResult = { status: "deleted"; bookId: string; lessonId: string } | { status: "gone" } | { status: "failed" };

/** Deletes ONE of the person's own lessons. Row security (lessons_own_row) already limits it to the signed-in person; user_id is asked for as well. Never throws. */
export async function deleteLessonForGood(client: TypedClient, userId: string, lessonId: string): Promise<DeleteLessonResult> {
  try {
    const { data, error } = await client.from("lessons").delete().eq("id", lessonId).eq("user_id", userId).select("id, book_id");
    if (error) {
      console.error("[delete lesson] the delete failed", error);
      return { status: "failed" };
    }
    const row = (data ?? [])[0];
    if (!row) return { status: "gone" };
    return { status: "deleted", bookId: row.book_id };
  } catch (e) {
    console.error("[delete lesson] the delete threw", e);
    return { status: "failed" };
  }
}

/** Deletes ONE of the person's own cards (cards_own_row limits it too). Never throws. */
export async function deleteCardForGood(client: TypedClient, userId: string, cardId: string): Promise<DeleteCardResult> {
  try {
    const { data, error } = await client.from("cards").delete().eq("id", cardId).eq("user_id", userId).select("id, book_id, lesson_id");
    if (error) {
      console.error("[delete card] the delete failed", error);
      return { status: "failed" };
    }
    const row = (data ?? [])[0];
    if (!row) return { status: "gone" };
    return { status: "deleted", bookId: row.book_id, lessonId: row.lesson_id };
  } catch (e) {
    console.error("[delete card] the delete threw", e);
    return { status: "failed" };
  }
}
