import { createBrowserClient } from "@supabase/ssr";
import { supabasePublicEnv } from "./env";

/** Browser client: anon key plus the signed-in person's own session, so row security applies. */
export function createClient() {
  const { url, anonKey } = supabasePublicEnv();
  return createBrowserClient(url, anonKey);
}
