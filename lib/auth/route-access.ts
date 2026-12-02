/**
 * Who may open which path. The proxy (proxy.ts) enforces this for every request; each private page layout and
 * API route checks the session again on its own (defense in depth: the proxy is a fast first wall, not the only one).
 *
 * Default is PRIVATE. A path is public only if it is listed here, exactly. Anything else (including every /api path)
 * needs a signed-in user.
 */

/** Pages a signed-out person may open. Exact match, case-sensitive, no trailing slash. */
export const PUBLIC_PAGES: readonly string[] = ["/", "/login", "/signup", "/forgot-password"];

/**
 * Pages that are only for signed-out people: a signed-in visitor is sent home instead.
 * (The password-reset page is NOT here: it needs the session the emailed link creates.)
 */
export const SIGNED_OUT_ONLY_PAGES: readonly string[] = ["/login", "/signup", "/forgot-password"];

/** Route handlers that must work without a session because they CREATE it (the emailed-link landing). */
export const PUBLIC_ROUTE_HANDLERS: readonly string[] = ["/auth/confirm"];

/** Where a signed-in person lands by default. */
export const HOME_PATH = "/home";
export const LOGIN_PATH = "/login";

export type PathAccess = "public" | "private";

export function classifyPath(pathname: string): PathAccess {
  if (PUBLIC_PAGES.includes(pathname) || PUBLIC_ROUTE_HANDLERS.includes(pathname)) return "public";
  return "private";
}

export function isSignedOutOnly(pathname: string): boolean {
  return SIGNED_OUT_ONLY_PAGES.includes(pathname);
}

export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}
