import type { SupabaseClient } from "@supabase/supabase-js";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";

/**
 * Books that will never finish on their own, found by the step route on every poll (the cron hits it each minute):
 *   - 'processing' with NO ingestion_jobs row, for over NO_JOB_AFTER_MS. finalizeBookUpload used to leave these when the
 *     job insert failed, and anything that took a job row away leaves the same thing. Nothing would ever claim them.
 *   - a job that is not done/failed, was claimed at least once, and has not been touched for over STALLED_AFTER_MS. updated_at moves on every claim,
 *     advance and failure, and one step is one chunk (a lease is 6 minutes), so an hour of silence is a dead job.
 *   - a book still 'processing' whose job is already 'failed'. Failing a book is two writes (the job, then the book: fail-book.ts, and
 *     part 2 below); if the app stopped between them, or the second write errored, the book was left on "Processing" forever
 *     (part 1 needs a book with NO job, part 2 skips failed jobs). A job only leaves 'failed' through retry_book_ingestion, which needs the
 *     book to be 'failed' first and resets job and book in one transaction, so a processing book with a failed job is never one being retried.
 * All are marked FAILED with a message that is retryable, so the library shows "Try again" (retry_book_ingestion, 271).
 *
 * Bounded (SWEEP_LIMIT rows per query per poll, oldest first) and idempotent: every write is guarded by the state it
 * expects, so a second poll, or two polls at once, finds nothing left to do for a book already failed.
 * Never throws: the poll's real work (claiming a job) must not depend on housekeeping.
 */
export const NO_JOB_AFTER_MS = 10 * 60 * 1000;
export const STALLED_AFTER_MS = 60 * 60 * 1000;
export const SWEEP_LIMIT = 25;
/**
 * A failed job is given this long before its still-processing book is repaired, so the sweep never races the step route's own second write
 * (which carries the specific message for the person) in the moment between the two. Far longer than that write takes, far shorter than a person waits.
 */
export const FAILED_JOB_GRACE_MS = 2 * 60 * 1000;
export const STUCK_BOOK_MESSAGE = "This book stopped making progress while it was being processed. Tap Try again.";

export const FAILED_JOB_BOOK_MESSAGE = "Processing this book failed. Tap Try again.";

export type SweepResult = { failedNoJob: number; failedStalled: number; unparked: number; repairedFailedJob: number };

export async function sweepStuckBooks(supabase: SupabaseClient, now: Date = new Date()): Promise<SweepResult> {
  const result: SweepResult = { failedNoJob: 0, failedStalled: 0, unparked: 0, repairedFailedJob: 0 };
  try {
    // 1. processing books with no job row.
    const noJobCutoff = new Date(now.getTime() - NO_JOB_AFTER_MS).toISOString();
    const { data: processing } = await untypedFrom(supabase, "books")
      .select("id")
      .eq("status", "processing")
      .lt("created_at", noJobCutoff)
      .order("created_at", { ascending: true })
      .limit(SWEEP_LIMIT)
      .returns<{ id: string }[]>();
    const processingIds = (processing ?? []).map((b) => b.id);
    if (processingIds.length > 0) {
      const { data: jobs } = await untypedFrom(supabase, "ingestion_jobs").select("book_id").in("book_id", processingIds).returns<{ book_id: string }[]>();
      const withJob = new Set((jobs ?? []).map((j) => j.book_id));
      for (const id of processingIds.filter((i) => !withJob.has(i))) {
        const { error } = await untypedFrom(supabase, "books").update({ status: "failed", error_message: STUCK_BOOK_MESSAGE }).eq("id", id).eq("status", "processing");
        if (!error) result.failedNoJob += 1;
      }
    }

    // 2. jobs that stopped moving.
    const stalledCutoff = new Date(now.getTime() - STALLED_AFTER_MS).toISOString();
    const { data: stalled } = await untypedFrom(supabase, "ingestion_jobs")
      .select("id, book_id")
      .not("stage", "in", "(done,failed)")
      // A job nobody has claimed yet is waiting its turn, not stalled: claim_ingestion_job is FIFO and takes one job per
      // poll, so a book uploaded behind a multi-hour book sits 'queued' with an untouched updated_at. Only a job that was
      // claimed once (it has a lease) can have stopped moving.
      .or("stage.neq.queued,leased_until.not.is.null")
      // A job PARKED for the owner's agent (book ingestion with no key) is waiting on work that takes hours; its updated_at does not move
      // while it waits. Step 3 below decides when a parked job has nothing left to wait for.
      .is("waiting_on_agent_since", null)
      .lt("updated_at", stalledCutoff)
      .order("updated_at", { ascending: true })
      .limit(SWEEP_LIMIT)
      .returns<{ id: string; book_id: string }[]>();
    for (const job of stalled ?? []) {
      const { error: jobError } = await untypedFrom(supabase, "ingestion_jobs")
        .update({ stage: "failed", last_error: `stalled: no progress for over ${STALLED_AFTER_MS / 60000} minutes (swept)` })
        .eq("id", job.id)
        .not("stage", "in", "(done,failed)");
      if (jobError) continue;
      // If this second write errors the job is already failed and the book is picked up by step 2b on a later poll.
      await untypedFrom(supabase, "books").update({ status: "failed", error_message: STUCK_BOOK_MESSAGE }).eq("id", job.book_id).eq("status", "processing");
      result.failedStalled += 1;
    }

    // 2b. books still 'processing' whose job is already 'failed' (a crash or an error between the two writes of failing a book).
    const failedJobCutoff = new Date(now.getTime() - FAILED_JOB_GRACE_MS).toISOString();
    const { data: processingNow } = await untypedFrom(supabase, "books")
      .select("id")
      .eq("status", "processing")
      .lt("created_at", failedJobCutoff)
      .order("created_at", { ascending: true })
      .limit(SWEEP_LIMIT)
      .returns<{ id: string }[]>();
    const processingNowIds = (processingNow ?? []).map((b) => b.id);
    if (processingNowIds.length > 0) {
      const { data: failedJobs } = await untypedFrom(supabase, "ingestion_jobs")
        .select("book_id")
        .in("book_id", processingNowIds)
        .eq("stage", "failed")
        .lt("updated_at", failedJobCutoff)
        .returns<{ book_id: string }[]>();
      for (const j of failedJobs ?? []) {
        // select() after the update returns the rows it really changed, so a book the step route failed meanwhile is not counted.
        const { data: changed, error } = await untypedFrom(supabase, "books")
          .update({ status: "failed", error_message: FAILED_JOB_BOOK_MESSAGE })
          .eq("id", j.book_id)
          .eq("status", "processing")
          .select("id")
          .returns<{ id: string }[]>();
        if (!error) result.repairedFailedJob += (changed ?? []).length;
      }
    }

    // 3. parked jobs with nothing left to wait for. A parked job is only ever released by a submitted result; if the agent's steps are all gone
    //    (finished, cancelled, expired) nobody would release it. Unpark it so the step route re-plans: it continues, or fails the book with the real
    //    reason (the planner knows which step died). This sweep never fails a parked book itself.
    const { data: parkedJobs } = await untypedFrom(supabase, "ingestion_jobs")
      .select("id, book_id")
      .not("waiting_on_agent_since", "is", null)
      .not("stage", "in", "(done,failed)")
      .order("updated_at", { ascending: true })
      .limit(SWEEP_LIMIT)
      .returns<{ id: string; book_id: string }[]>();
    for (const job of parkedJobs ?? []) {
      const { data: live } = await untypedFrom(supabase, "agent_jobs")
        .select("id")
        .eq("subject_id", job.book_id)
        .eq("kind", "self_mastery.book_stage")
        .in("status", ["pending", "claimed", "applying"])
        .gt("expires_at", now.toISOString())
        .limit(1)
        .returns<{ id: string }[]>();
      if ((live ?? []).length > 0) continue;
      const { error: unparkError } = await untypedFrom(supabase, "ingestion_jobs").update({ waiting_on_agent_since: null }).eq("id", job.id).not("waiting_on_agent_since", "is", null);
      if (!unparkError) result.unparked += 1;
    }
  } catch (e) {
    console.error("[self-mastery ingestion] stuck-book sweep failed", e instanceof Error ? e.message : e);
  }
  return result;
}
