import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabasePublicEnv } from "./env";
import { verifyClaims } from "./availability";
import { timeoutFetch } from "./timeout-fetch";
import type { Database } from "./database.types";

export interface SessionResult {
  /** The signed-in person's id (the verified `sub` claim), or null when signed out. */
  userId: string | null;
  /** True when the auth service could not be reached: there is no answer to "who is this", which is neither "signed in" nor "signed out". */
  unavailable: boolean;
  /** Carries any refreshed session cookies. Return it, or copy its cookies onto a redirect (see `withSessionCookies`). */
  response: NextResponse;
}

/**
 * Refreshes the session (rotates an expired access token) and says who the caller is.
 * getClaims() checks the token signature locally instead of calling the auth server on every request.
 * Tradeoff: a session revoked elsewhere stays valid until its access token expires; row security still applies
 * to every query, and actions that change credentials must not rely on this alone.
 */
export async function readSession(request: NextRequest): Promise<SessionResult> {
  const { url, anonKey } = supabasePublicEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(url, anonKey, {
    global: { fetch: timeoutFetch },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const outcome = await verifyClaims(supabase.auth);
  return { userId: outcome.kind === "user" ? outcome.claims.sub : null, unavailable: outcome.kind === "unavailable", response };
}

/** Put the (possibly refreshed) session cookies of `from` onto `to`, e.g. a redirect built after the session check. */
export function withSessionCookies(to: NextResponse, from: NextResponse): NextResponse {
  from.cookies.getAll().forEach((cookie) => to.cookies.set(cookie));
  return to;
}
