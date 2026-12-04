import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabasePublicEnv } from "./env";
import { phoneToken } from "./phone-token";
import { timeoutFetch } from "./timeout-fetch";
import type { Database } from "./database.types";

/** Server client for pages, actions and route handlers: anon key plus the request's own session cookies. */
export async function createClient() {
  // Reading the cookies FIRST marks every caller as per-request (never prerendered at build time, when no settings exist).
  const cookieStore = await cookies();
  const { url, anonKey } = supabasePublicEnv();

  // Inside the phone route only (lib/supabase/phone-token.ts): the person is the phone's token, never a cookie.
  const token = phoneToken();
  if (token) return phoneClient(url, anonKey, token);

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

/**
 * The person's client for a phone request: every database call carries their token (row rules apply exactly as on the web), no cookie
 * is read or written, and the sign-in check (getClaims, used by getAuthedUser) verifies that same token. Nothing refreshes it here:
 * the phone refreshes its own session.
 */
function phoneClient(url: string, anonKey: string, token: string) {
  const client = createServerClient<Database>(url, anonKey, {
    global: { fetch: timeoutFetch, headers: { Authorization: `Bearer ${token}` } },
    cookies: { getAll: () => [], setAll: () => {} },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const getClaims = client.auth.getClaims.bind(client.auth);
  // Without a stored session getClaims() would answer "signed out"; given the token it verifies it (signature and expiry).
  client.auth.getClaims = ((jwt?: string, options?: Parameters<typeof getClaims>[1]) => getClaims(jwt ?? token, options)) as typeof client.auth.getClaims;
  return client;
}
