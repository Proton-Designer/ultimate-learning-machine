import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabasePublicEnv } from "./env";
import { timeoutFetch } from "./timeout-fetch";
import type { Database } from "./database.types";

/** Server client for pages, actions and route handlers: anon key plus the request's own session cookies. */
export async function createClient() {
  // Reading the cookies FIRST marks every caller as per-request (never prerendered at build time, when no settings exist).
  const cookieStore = await cookies();
  const { url, anonKey } = supabasePublicEnv();

  return createServerClient<Database>(url, anonKey, {
    global: { fetch: timeoutFetch },
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component: the proxy refreshes the session cookies instead.
        }
      },
    },
  });
}
