import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { bracketStage, describeError } from "@/lib/self-mastery/ingestion/telemetry";
import { STAGE_HANDLERS, type StageWorkResult } from "@/lib/self-mastery/ingestion/worker-stages";
import { recordIngestionDriverHeartbeat } from "@/lib/self-mastery/ingestion-availability";
import { sweepStuckBooks } from "@/lib/self-mastery/ingestion/stuck-sweep";
import { sweepAbandonedUploads } from "@/lib/self-mastery/ingestion/abandoned-uploads";
import { drainPendingStorageDeletions } from "@/lib/self-mastery/ingestion/storage-drain";
import { sweepAgentJobs } from "@/lib/agent-jobs/sweep";
import { planAgentStage } from "@/lib/self-mastery/ingestion/agent-stage";
import { estimateBookProgressPct } from "@/lib/self-mastery/ingestion-progress";
import { untypedFrom, untypedRpc } from "@/lib/self-mastery/untyped-from";
import { failBook } from "@/lib/self-mastery/ingestion/fail-book";
import { GatewayCallFailedError } from "@/lib/self-mastery/ingestion/llm/gateway-provider";
import type { IngestStage } from "@/lib/self-mastery/types";
import { runStepLoop, type StepOutcome } from "@/lib/self-mastery/ingestion/step-loop";
import { AI_BLOCK_MESSAGE } from "@/lib/self-mastery/ingestion/failure-messages";
import { HOP_HEADER, kickNextHop, parseHop } from "@/lib/self-mastery/ingestion/step-chain";
import { requireIngestionSecret } from "@/lib/self-mastery/ingestion/route-secret";

/**
 * Book processing, one invocation at a time. The database timer (a cron job that calls this route with the shared secret, see the
 * schema's timer section) POSTs here; each call refuses unless the secret is right, records a heartbeat, does some housekeeping, then
 * runs processing steps (claim a job, do one stage's work, advance the cursor) until its time budget is spent or nothing is left.
 * Safe to call twice at once: a job is claimed with a lock and advancing is a compare-and-set, so the second caller steps aside.
 * A call that ran out of time asks the database to call again (a limited chain); the timer is the fallback.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 280;

async function fetchStageTotal(supabase: SupabaseClient, stage: IngestStage, bookId: string): Promise<number | null> {
  if (stage === "extracting_lessons") {
    const { count, error } = await supabase
      .from("source_chunks")
      .select("id", { count: "exact", head: true })
      .eq("book_id", bookId);
    return error || count === null ? null : count;
  }
  if (stage === "verifying_grounding" || stage === "generating_cards") {
    const { count, error } = await supabase
      .from("lessons")
      .select("id", { count: "exact", head: true })
      .eq("book_id", bookId)
      .not("rank", "is", null);
    return error || count === null ? null : count;
  }
  return null;
}

async function syncBookProgress(supabase: SupabaseClient, bookId: string, stage: IngestStage, chunkIndex: number | null): Promise<void> {
  const total = await fetchStageTotal(supabase, stage, bookId);
  const nextProgressPct = estimateBookProgressPct(stage, chunkIndex, total);

  const { error: stageSyncError } = await untypedFrom(supabase, "books").update({ stage }).eq("id", bookId);
  if (stageSyncError) {
    console.error("[self-mastery ingestion] failed to sync books.stage", stageSyncError.message);
  }

  if (nextProgressPct !== null) {
    const { error: progressSyncError } = await untypedFrom(supabase, "books")
      .update({ progress_pct: nextProgressPct })
      .eq("id", bookId)
      .lt("progress_pct", nextProgressPct);
    if (progressSyncError) {
      console.error("[self-mastery ingestion] failed to sync books.progress_pct", progressSyncError.message);
    }
  }
}

async function runStep(supabase: ReturnType<typeof createServiceRoleClient>): Promise<StepOutcome> {
  const halt = (body: Record<string, unknown>, init?: { status?: number }): StepOutcome => ({ kind: "halt", status: init?.status ?? 200, body });

  const { data: job, error: claimError } = await supabase.rpc("claim_ingestion_job");
  if (claimError) {
    return halt({ ok: false, reason: "claim_failed", error: claimError.message }, { status: 500 });
  }
  if (!job || job.id === null) {
    return { kind: "no_job", status: 200, body: { ok: true, reason: "no_eligible_job" } };
  }

  const handler = STAGE_HANDLERS[job.stage];
  if (!handler) {
    return halt(
      { ok: false, reason: "stage_not_implemented", stage: job.stage, jobId: job.id },
      { status: 501 },
    );
  }

  const expectedStage = job.stage;
  const expectedChunkIndex = job.cursor_chunk_index;
  const expectedAttempt = job.cursor_attempt;

  let agentAdvance: StageWorkResult | null = null;
  try {
    const plan = await planAgentStage(supabase, { id: job.id, book_id: job.book_id, user_id: job.user_id, stage: job.stage });
    if (plan.kind === "park") {
      const { error: parkError } = await untypedRpc(supabase, "park_ingestion_job", {
        p_job_id: job.id,
        p_expected_stage: expectedStage,
        p_expected_chunk_index: expectedChunkIndex,
        p_expected_attempt: expectedAttempt,
      });
      if (parkError) return halt({ ok: false, reason: "park_failed", error: parkError.message }, { status: 500 });
      return { kind: "advanced", status: 200, body: { ok: true, jobId: job.id, stage: expectedStage, reason: "parked_for_agent", waitingFor: plan.waitingFor } };
    }
    if (plan.kind === "fail") {
      const failed = await failBook(supabase, { jobId: job.id, bookId: job.book_id, jobErrorMessage: plan.jobMessage, bookErrorMessage: plan.bookMessage });
      return halt({ ok: false, reason: "agent_step_failed", stage: expectedStage, error: plan.jobMessage, bookMarkedFailed: failed.ok && failed.bookMarked }, { status: 500 });
    }
    if (plan.kind === "advance") agentAdvance = { nextStage: plan.nextStage, nextChunkIndex: plan.nextChunkIndex };
  } catch (e) {
    return halt({ ok: false, reason: "agent_plan_failed", stage: expectedStage, error: describeError(e) }, { status: 500 });
  }

  let work;
  try {
    work = await bracketStage(
      supabase,
      { jobId: job.id, stage: expectedStage, chunkIndex: expectedChunkIndex, attempt: expectedAttempt },
      (): Promise<StageWorkResult> => (agentAdvance ? Promise.resolve(agentAdvance) : handler({ job, supabase })),
    );
  } catch (e) {
    const errorMessage = describeError(e);

    if (e instanceof GatewayCallFailedError && e.blockKind) {
      const failed = await failBook(supabase, {
        jobId: job.id,
        bookId: job.book_id,
        jobErrorMessage: `${expectedStage} (chunk ${expectedChunkIndex}): ${e.blockKind} -- ${errorMessage}`,
        bookErrorMessage: AI_BLOCK_MESSAGE[e.blockKind],
      });
      return halt(
        { ok: false, reason: "ai_blocked", blockKind: e.blockKind, stage: expectedStage, chunkIndex: expectedChunkIndex, error: errorMessage, bookMarkedFailed: failed.ok && failed.bookMarked },
        { status: 500 },
      );
    }

    if (job.cursor_attempt >= job.max_attempts) {
      const isContentShapedFailure =
        e instanceof GatewayCallFailedError &&
        (e.errorKind === "timeout" || e.errorKind === "empty_content");

      if (expectedChunkIndex !== null && isContentShapedFailure) {
        const nextChunkIndex = expectedChunkIndex + 1;
        const skipReason = `${expectedStage} (chunk ${expectedChunkIndex}): SKIPPED after exhausting ${job.max_attempts} attempts -- content-shaped failure (${e.errorKind}): ${errorMessage}`;

        // An idea whose check never finished must not count as checked: it loses its rank (as a rejected one does), so no cards are made for it.
        // It stays saved as "archived". Before the skip, so a failed write cannot let it through (the error below then fails the book).
        if (expectedStage === "verifying_grounding") {
          const { error: dropError } = await supabase
            .from("lessons")
            .update({ rank: null })
            .eq("book_id", job.book_id)
            .eq("rank", expectedChunkIndex)
            .eq("status", "archived");
          if (dropError) {
            const failed = await failBook(supabase, {
              jobId: job.id,
              bookId: job.book_id,
              jobErrorMessage: `${skipReason} -- AND taking the unchecked idea out failed: ${dropError.message}`,
              bookErrorMessage: "Something went wrong while processing this book. Please try uploading it again.",
            });
            return halt(
              { ok: false, reason: "unchecked_idea_not_taken_out", stage: expectedStage, chunkIndex: expectedChunkIndex, error: errorMessage, bookMarkedFailed: failed.ok && failed.bookMarked },
              { status: 500 },
            );
          }
        }

        const { data: skipped, error: skipError } = await untypedRpc<{
          skipped_positions: number;
          consecutive_skipped_positions: number;
        }>(supabase, "skip_ingestion_cursor_position", {
          p_job_id: job.id,
          p_expected_stage: expectedStage,
          p_expected_chunk_index: expectedChunkIndex,
          p_expected_attempt: expectedAttempt,
          p_next_stage: expectedStage,
          p_next_chunk_index: nextChunkIndex,
          p_skip_reason: skipReason,
        });

        if (skipError) {
          const failed = await failBook(supabase, {
            jobId: job.id,
            bookId: job.book_id,
            jobErrorMessage: `${skipReason} -- AND skip_ingestion_cursor_position itself failed: ${skipError.message}`,
            bookErrorMessage: "Something went wrong while processing this book. Please try uploading it again.",
          });
          return halt(
            { ok: false, reason: "chunk_skip_failed", stage: expectedStage, chunkIndex: expectedChunkIndex, error: errorMessage, skipError: skipError.message, bookMarkedFailed: failed.ok && failed.bookMarked },
            { status: 500 },
          );
        }

        const alreadySkipped = skipped === null;

        if (!alreadySkipped && expectedStage !== "done" && expectedStage !== "failed") {
          await syncBookProgress(supabase, job.book_id, expectedStage, nextChunkIndex);
        }

        const CONSECUTIVE_SKIP_LIMIT = 3;
        const SKIP_RATIO_LIMIT = 0.25;
        const MIN_POSITIONS_FOR_RATIO_CHECK = 4;
        const consecutiveSkipped = skipped?.consecutive_skipped_positions ?? 0;
        const totalSkipped = skipped?.skipped_positions ?? 0;
        const ratioTripped = nextChunkIndex >= MIN_POSITIONS_FOR_RATIO_CHECK && totalSkipped / nextChunkIndex > SKIP_RATIO_LIMIT;
        const circuitTripped = !alreadySkipped && (consecutiveSkipped >= CONSECUTIVE_SKIP_LIMIT || ratioTripped);

        if (circuitTripped) {
          const providerReason =
            e.errorKind === "timeout"
              ? "The AI provider kept timing out while processing this book."
              : "The AI provider kept returning empty responses while processing this book.";
          const failed = await failBook(supabase, {
            jobId: job.id,
            bookId: job.book_id,
            jobErrorMessage: `${expectedStage}: circuit breaker tripped after ${totalSkipped} skips (${consecutiveSkipped} consecutive) -- last: ${skipReason}`,
            bookErrorMessage: `${providerReason} Please try again later.`,
          });
          return halt(
            {
              ok: false,
              reason: "circuit_breaker_tripped",
              stage: expectedStage,
              chunkIndex: expectedChunkIndex,
              skippedPositions: totalSkipped,
              consecutiveSkippedPositions: consecutiveSkipped,
              bookMarkedFailed: failed.ok && failed.bookMarked,
            },
            { status: 500 },
          );
        }

        return halt({
          ok: true,
          reason: "chunk_skipped_after_exhausted_attempts",
          stage: expectedStage,
          chunkIndex: expectedChunkIndex,
          nextChunkIndex,
          alreadySkipped,
          errorKind: e.errorKind,
          skippedPositions: totalSkipped,
          consecutiveSkippedPositions: consecutiveSkipped,
        });
      }

      const failed = await failBook(supabase, {
        jobId: job.id,
        bookId: job.book_id,
        jobErrorMessage: `${expectedStage} (chunk ${expectedChunkIndex}): exhausted ${job.max_attempts} attempts -- last error: ${errorMessage}`,
        bookErrorMessage: "Something went wrong while processing this book. Please try uploading it again.",
      });
      if (!failed.ok) {
        return halt(
          { ok: false, reason: "stage_work_failed_and_could_not_mark_failed", stage: expectedStage, chunkIndex: expectedChunkIndex, error: errorMessage, failError: failed.failError },
          { status: 500 },
        );
      }

      return halt(
        { ok: false, reason: "attempts_exhausted", stage: expectedStage, chunkIndex: expectedChunkIndex, maxAttempts: job.max_attempts, error: errorMessage },
        { status: 500 },
      );
    }

    return halt(
      { ok: false, reason: "stage_work_failed", stage: expectedStage, chunkIndex: expectedChunkIndex, error: errorMessage },
      { status: 500 },
    );
  }

  const { data: advanced, error: advanceError } = await supabase.rpc("advance_ingestion_cursor", {
    p_job_id: job.id,
    p_expected_stage: expectedStage,
    p_expected_chunk_index: expectedChunkIndex as number,
    p_expected_attempt: expectedAttempt,
    p_next_stage: work.nextStage,
    p_next_chunk_index: work.nextChunkIndex as number,
  });
  if (advanceError) {
    return halt({ ok: false, reason: "advance_failed", error: advanceError.message }, { status: 500 });
  }

  if (work.nextStage !== "done" && work.nextStage !== "failed") {
    await syncBookProgress(supabase, job.book_id, work.nextStage, work.nextChunkIndex);
  }

  return {
    kind: advanced === null ? "stopped" : "advanced",
    status: 200,
    body: {
      ok: true,
      jobId: job.id,
      stage: expectedStage,
      chunkIndex: expectedChunkIndex,
      alreadyAdvanced: advanced === null,
      nextStage: work.nextStage,
      nextChunkIndex: work.nextChunkIndex,
    },
  };
}

async function handleAuthenticated(request: Request) {

  const supabase = createServiceRoleClient();

  await recordIngestionDriverHeartbeat(supabase);

  await sweepStuckBooks(supabase);
  await sweepAbandonedUploads(supabase);
  await drainPendingStorageDeletions(supabase);
  await sweepAgentJobs(supabase);

  const hop = parseHop(request.headers.get(HOP_HEADER));
  const result = await runStepLoop(() => runStep(supabase));
  const chained = result.stoppedBy === "budget" ? await kickNextHop(supabase, hop) : false;
  return NextResponse.json(
    { ...result.body, loop: { steps: result.steps, elapsedMs: result.elapsedMs, stoppedBy: result.stoppedBy, chained, hop } },
    { status: result.status },
  );
}

/** The route's only method. The secret is checked here, first, in the handler itself (the proxy lets this path through without a session). */
export async function POST(request: Request) {
  const denied = requireIngestionSecret(request);
  if (denied) return denied;
  return handleAuthenticated(request);
}
