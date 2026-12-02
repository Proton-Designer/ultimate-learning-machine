import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";

/**
 * Is book ingestion actually available in this deployment?
 *
 * WHY THIS EXISTS: an upload stores the file, sets the book to `processing` and inserts an `ingestion_jobs` row at
 * `stage: "queued"`. If nothing consumes that queue, the book strands at "processing" forever with no timeout and no
 * failure path. That is worse than not offering the feature: an inviting button that silently eats a file reads as a
 * broken app, not an unfinished one.
 *
 * GATED ON A LIVE CONSUMER, NOT ON A CREDENTIAL. A user's AI key lets you CALL a model, but ingestion needs a
 * process that claims `ingestion_jobs`, parses the file and writes lessons and cards. The same goes for the route's
 * own bearer secret (SELF_MASTERY_INGESTION_SECRET): a secret that lets a caller authenticate to the route is not
 * proof that anything calls it on a schedule. An operator could set it and forget (or fail) to create the timer, and
 * the gate would open on a route nobody is polling.
 *
 * So the signal is `ingestion_driver_heartbeats`, a one-row table the route writes on every authenticated
 * invocation, including when there was no job to claim (see `recordIngestionDriverHeartbeat` below and the route's
 * call site). Its recency means "something authenticated hit this route within the last few minutes", which is what
 * a user uploading a book needs to be true. If the driver stops (disabled, broken, mis-scheduled, secret mismatch)
 * the gate closes itself within `HEARTBEAT_STALE_AFTER_MS`, with nobody needing to flip a flag back.
 *
 * Server-only. The UI hides the affordance and the upload action refuses independently: a UI-only guard and a
 * server guard look the same in a click-through, and only the server one is the invariant.
 */

// The driver's timer (in the schema migration) fires every minute ONLY while a job is open; when idle it pings every
// 10 minutes, so the app is not invoked 1,440 times a day for nothing. 25 minutes is two and a half idle pings: enough to
// absorb a missed ping or a slow deploy without flapping the upload button, while still closing within half an hour if the
// driver genuinely stops.
const HEARTBEAT_STALE_AFTER_MS = 25 * 60 * 1000;

const HEARTBEAT_COLLECTION = "ingestion_driver_heartbeats";
const HEARTBEAT_ROW_ID = 1;

/**
 * Reads the driver's own liveness signal. Uses its OWN service-role client
 * rather than accepting the caller's session client — this is
 * infrastructure state (is the driver alive), not user data, and every
 * call site (a Server Component rendering the library, a Server Action
 * deciding whether to accept an upload) needs the same answer regardless
 * of whose session is asking. Fails CLOSED: any read error (table not yet
 * migrated, connection failure, no row) reads as unavailable.
 */
export async function isIngestionAvailable(): Promise<boolean> {
  const supabase = createServiceRoleClient();
  const { data, error } = await untypedFrom(supabase, HEARTBEAT_COLLECTION)
    .select("last_polled_at")
    .eq("id", HEARTBEAT_ROW_ID)
    .maybeSingle()
    .returns<{ last_polled_at: string } | null>();
  if (error || !data) return false;

  const ageMs = Date.now() - new Date(data.last_polled_at).getTime();
  return ageMs < HEARTBEAT_STALE_AFTER_MS;
}

/**
 * Writes the driver's liveness signal. Called by
 * app/api/self-mastery/ingestion/step's route on every authenticated
 * invocation — success, failure, or "nothing to do" alike — because the
 * fact being recorded is "something authenticated reached this route just
 * now," not "a job existed" or "a job succeeded." Best-effort: a failure to
 * write the heartbeat must never fail the invocation that's actually doing
 * (or attempting) real ingestion work, so this only logs and returns
 * false rather than throwing. The caller passes its own already-created
 * service-role client rather than this file creating a second one per
 * invocation.
 */
export async function recordIngestionDriverHeartbeat(supabase: SupabaseClient): Promise<boolean> {
  const { error } = await untypedFrom(supabase, HEARTBEAT_COLLECTION)
    .update({ last_polled_at: new Date().toISOString() })
    .eq("id", HEARTBEAT_ROW_ID);
  if (error) {
    console.error("[self-mastery] recordIngestionDriverHeartbeat: write failed", error.message);
    return false;
  }
  return true;
}

/** Shown wherever the upload affordance would otherwise be. Honest, not coy. */
export const INGESTION_UNAVAILABLE_MESSAGE =
  "Adding books isn't available right now: the service that turns a book into lesson cards isn't running. Your library and your reviews still work.";
