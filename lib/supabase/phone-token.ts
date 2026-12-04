import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The phone app's sign-in, for ONE request of the phone route (app/api/phone) only.
 *
 * The phone has no cookies; it sends its Supabase access token as `Authorization: Bearer ...`. Inside runAsPhone, createClient()
 * (lib/supabase/server.ts) builds the person's client from that token instead of from cookies, so the web's own actions
 * (requireUser, row rules, the same checks) run unchanged for the phone. Outside runAsPhone nothing changes: every web page and
 * action reads cookies as before, and a token sent to any other address is ignored.
 */
const store = new AsyncLocalStorage<string>();

/** A token is three base64url parts; anything else is refused before it is used. Long enough for any real token, short enough to bound it. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const TOKEN_MAX = 8192;

/** The bearer token of a request, or null when there is none or it is not token-shaped. */
export function bearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const m = /^Bearer ([^\s]+)$/.exec(authorization);
  if (!m) return null;
  const token = m[1];
  if (token.length > TOKEN_MAX || !TOKEN_SHAPE.test(token)) return null;
  return token;
}

export function runAsPhone<T>(token: string, fn: () => Promise<T>): Promise<T> {
  return store.run(token, fn);
}

/** The phone's token while inside runAsPhone; null everywhere else (every web request). */
export function phoneToken(): string | null {
  return store.getStore() ?? null;
}

/**
 * The claim that marks the AI connector's own session (lib/mcp/session.ts CONNECTOR_SESSION_CLAIM). Written out here because only
 * lib/mcp/act-as.ts may import that file (route-guards test); a test pins that the two names are the same.
 */
export const CONNECTOR_CLAIM = "ulm_connector";
