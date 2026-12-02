import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * The service-role client: bypasses row security entirely. Server code only, never on behalf of a
 * signed-in user's own request, never imported from client code.
 *
 * Untyped for now: the generated database types arrive with the account-setup card, which replaces
 * this file's `createSupabaseClient(...)` call with `createSupabaseClient<Database>(...)`.
 */
export function createServiceRoleClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL environment variable.");
  }
  if (!serviceRoleKey) {
    throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY environment variable.");
  }

  return createSupabaseClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
