import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";

/**
 * Is book processing actually running in this deployment?
 *
 * An upload with nothing to process it would leave the book at "processing" forever, which is worse than not offering the
 * feature. So uploads are gated on a live consumer, not on a credential: the processing route (app/api/self-mastery/ingestion/step)
 * writes a heartbeat on every authenticated call, and an upload is accepted only while that heartbeat is recent. A secret or an
 * AI key being set proves nothing about whether anything is consuming the queue.
 *
 * Server-only. The screen hides the button AND the upload action refuses on its own: a hidden button is not a guard.
 */

// The timer fires every minute only while a job is open, and pings every 10 minutes when idle. 25 minutes is two and a half
// idle pings: enough to absorb a missed ping or a slow deploy without flapping the upload button, short enough to close
// within half an hour if the timer genuinely stops.
const HEARTBEAT_STALE_AFTER_MS = 25 * 60 * 1000;

const HEARTBEAT_COLLECTION = "ingestion_driver_heartbeats";
const HEARTBEAT_ROW_ID = 1;

/**
 * Reads the driver's liveness signal with its OWN service-role client: this is infrastructure state, not user data (the table is
 * server-only: row-level security with no policy), and every caller needs the same answer whoever is asking. Fails CLOSED: any
 * read error or a missing row reads as unavailable.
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
 * Writes the liveness signal. Called by the processing route on every authenticated invocation (success, failure or "nothing to
 * do" alike), because the fact recorded is "something authenticated reached this route just now". Best-effort: a failed write is
 * logged and returns false, it never fails the invocation that is doing real work.
 */
export async function recordIngestionDriverHeartbeat(supabase: SupabaseClient): Promise<boolean> {
  const { error } = await untypedFrom(supabase, HEARTBEAT_COLLECTION)
    .update({ last_polled_at: new Date().toISOString() })
    .eq("id", HEARTBEAT_ROW_ID);
  if (error) {
    console.error("[ingestion] recordIngestionDriverHeartbeat: write failed", error.message);
    return false;
  }
  return true;
}

/** Shown wherever the upload affordance would otherwise be. */
export const INGESTION_UNAVAILABLE_MESSAGE =
  "Adding books isn't available right now: the service that turns a book into lesson cards isn't running. Your library and your reviews still work.";
