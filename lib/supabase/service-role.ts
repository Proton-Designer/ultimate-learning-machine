import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

/**
 * The service-role client: bypasses row security entirely. Server code only, never on behalf of a
 * signed-in user's own request, never imported from client code.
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

  return createSupabaseClient<Database>(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** True when the server key and the project address are both present (not empty). Lets other server code ask "is it set up?" without naming or reading the key. */
export function serviceRoleConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim().length > 0 && (env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().length > 0;
}
