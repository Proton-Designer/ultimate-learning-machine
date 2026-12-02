import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The limit on "check my AI key" tries: 10 in any 10 minutes per signed-in person. Each check makes a real call to an
 * outside AI provider, so the Save and Test buttons must not be hammerable (the counting is done in the database by
 * consume_key_check(), see supabase/migrations/20261202000100_key_check_limit.sql, with the caller's own client).
 *
 * FAILS CLOSED: if the limiter cannot be asked (the migration is not applied, the database is down) the check is
 * refused. A limiter that opens when it breaks would be no limiter.
 */

export type KeyCheckPermit = { allowed: true } | { allowed: false; message: string };

const BROKEN_MESSAGE = "Key checks are paused right now. Try again in a little while.";

export async function consumeKeyCheck(supabase: SupabaseClient): Promise<KeyCheckPermit> {
  try {
    const { data, error } = await supabase.rpc("consume_key_check");
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return { allowed: false, message: BROKEN_MESSAGE };
    const result = data as { allowed?: unknown; retry_after_seconds?: unknown };
    if (result.allowed === true) return { allowed: true };
    if (result.allowed === false) {
      const seconds = typeof result.retry_after_seconds === "number" && result.retry_after_seconds > 0 ? Math.ceil(result.retry_after_seconds) : 60;
      const minutes = Math.max(1, Math.ceil(seconds / 60));
      return { allowed: false, message: `Too many key checks. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.` };
    }
    return { allowed: false, message: BROKEN_MESSAGE };
  } catch {
    return { allowed: false, message: BROKEN_MESSAGE };
  }
}
