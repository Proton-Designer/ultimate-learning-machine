import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * PLACEHOLDER until the notifications card (11) copies Life OS's lib/notifications/book-ready-notification.ts here (it needs the
 * push-subscription code and the web-push package). Book processing calls this when a book becomes ready, inside a try/catch:
 * a missing notification never fails a book. Until then no "your book is ready" push is sent.
 */
export async function notifyBookReady(_supabase: SupabaseClient, _userId: string, _bookId: string): Promise<void> {
  // no notification yet
}
