import type { SupabaseClient } from "@supabase/supabase-js";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";
import { storable } from "@/lib/self-mastery/storable-text";

/**
 * Fail a book's processing for good: the job first, then the book.
 *
 * Why this order (job, then book). The job is what the step route claims, so once it is 'failed' nothing starts working on it again.
 * Book first would leave a book showing "Failed" (with a "Try again" button) while its job is still live: the job could be claimed again,
 * finish, and flip the book to "ready" under the person, or a retry could reset a job that is mid-work. Job first can only leave the
 * opposite, harmless-to-repair state: a failed job whose book still says "processing". The cleanup (stuck-sweep.ts, "failed job, book
 * still processing") finds that state and fixes the book within about 10 minutes (the timer calls the app at least that often), so a crash between the two writes, or an error on the second,
 * no longer leaves the book on "Processing" forever.
 *
 * The second write is tried twice (a one-off database error is the common case). If both fail, the job is still failed and
 * `bookMarked` is false: the caller must not claim the book was marked, and the cleanup will do it.
 */
export type FailBookResult = { ok: true; bookMarked: boolean } | { ok: false; failError: string };

export async function failBook(
  supabase: SupabaseClient,
  params: { jobId: string; bookId: string; jobErrorMessage: string; bookErrorMessage: string },
): Promise<FailBookResult> {
  const { error: failError } = await supabase
    .from("ingestion_jobs")
    .update({ stage: "failed", last_error: storable(params.jobErrorMessage) })
    .eq("id", params.jobId);
  if (failError) {
    return { ok: false, failError: failError.message };
  }

  let lastBookError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await untypedFrom(supabase, "books")
      .update({ status: "failed", error_message: storable(params.bookErrorMessage) })
      .eq("id", params.bookId);
    if (!error) return { ok: true, bookMarked: true };
    lastBookError = error.message;
  }
  console.error("[self-mastery ingestion] failed to sync books.status='failed' (the cleanup will repair it)", lastBookError);
  return { ok: true, bookMarked: false };
}
