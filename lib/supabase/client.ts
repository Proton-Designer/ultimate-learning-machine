import { createBrowserClient } from "@supabase/ssr";
import { supabasePublicEnv } from "./env";
import type { Database } from "./database.types";

/** Browser client: anon key plus the signed-in person's own session, so row security applies. */
export function createClient() {
  const { url, anonKey } = supabasePublicEnv();
  return createBrowserClient<Database>(url, anonKey);
}
