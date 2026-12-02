import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPushToUser, type SendPushDeps } from "./send-push";

/**
 * "Your book is ready", once per book, when processing finishes (called from the finalizing stage inside a try/catch: a missing
 * notification never fails a book). The message has no book text and not even the title: it says a book is ready and opens the library page.
 *
 * Once per book: the claim row (book_ready_notification_log, unique on book_id) is written BEFORE sending, so two runs at once cannot both
 * send. If nothing was delivered (no devices, keys not set up, every send failed) the claim is released so a later run can still notify.
 * A hidden (deleted) or missing book is never notified about.
 */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export async function notifyBookReady(supabase: SupabaseClient, userId: string, bookId: string, deps: SendPushDeps = {}): Promise<void> {
  const { data: book, error: bookError } = await supabase.from("books").select("id").eq("id", bookId).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (bookError) throw bookError;
  if (!book) return; // hidden or missing: nothing to tell anyone

  const { error: claimError } = await supabase.from("book_ready_notification_log").insert({ user_id: userId, book_id: bookId });
  if (claimError) {
    if (isUniqueViolation(claimError)) return; // already told (or another run is telling right now)
    throw claimError;
  }

  let delivered = 0;
  try {
    const result = await sendPushToUser(supabase, userId, { title: "Your book is ready", body: "Open it to start reading or reviewing.", url: `/library/${bookId}` }, deps);
    delivered = result.delivered;
  } finally {
    if (delivered === 0) {
      const { error: releaseError } = await supabase.from("book_ready_notification_log").delete().eq("user_id", userId).eq("book_id", bookId);
      if (releaseError) console.error("[notifyBookReady] could not release the claim for book", bookId, releaseError.message);
    }
  }
}
