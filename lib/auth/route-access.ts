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

/**
 * Route handlers the proxy lets through WITHOUT a session. Exact paths only (a longer path under one of them is private again).
 * Each one needs its own wall, and the source guard (lib/auth/source-guards.ts) insists on it:
 *   - SESSION_CREATING_ROUTES: the emailed-link landing, which is what creates the session.
 *   - OPEN_STATUS_ROUTES: the health address, which says only that the app is up. Its handler may not read settings, headers, the
 *     request or any database (the source guard checks that).
 *   - SECRET_GUARDED_ROUTES: machine callers with no person to sign in (the database timer). Every method of the handler must call the
 *     named check FIRST and return its refusal; the check compares a shared secret and refuses everything while the secret is unset.
 *   - OAUTH_ROUTES: the AI connector (card 14a sign-in, 14b entry address /api/mcp, which a bearer token opens). Callers are outside AI apps and a browser that may not be signed in yet, so
 *     the proxy cannot ask for a ULM session. Each one is its own wall (the source guard checks, per path): every handler first asks
 *     "is the connector on?" and answers "not found" while it is off; the discovery documents read nothing; register and token
 *     read no cookie and count failed tries; authorize reads the cookie session itself, needs a same-origin click and a registered redirect.
 */
export const SESSION_CREATING_ROUTES: readonly string[] = ["/auth/confirm"];
export const OPEN_STATUS_ROUTES: readonly string[] = ["/api/health"];
export const SECRET_GUARDED_ROUTES: Readonly<Record<string, RegExp>> = {
  "/api/self-mastery/ingestion/step": /\brequireIngestionSecret\s*\(/,
  "/api/notifications/due": /\brequireCronSecret\s*\(/,
};
export const OAUTH_ROUTES: readonly string[] = [
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/api/mcp/oauth/register",
  "/api/mcp/oauth/token",
  "/api/mcp/oauth/authorize",
  "/api/mcp",
];
/**
 * PHONE_ROUTES: the phone app's door (app/api/phone). The phone has no cookie session, so the proxy cannot ask for one; the route is its
 * own wall (the source guard checks): every handler first reads the bearer token and refuses without one, then runs inside runAsPhone
 * and checks the person with getAuthedUser (the token is verified there, signature and expiry).
 */
export const PHONE_ROUTES: readonly string[] = ["/api/phone"];
export const PUBLIC_ROUTE_HANDLERS: readonly string[] = [
  ...SESSION_CREATING_ROUTES,
  ...OPEN_STATUS_ROUTES,
  ...Object.keys(SECRET_GUARDED_ROUTES),
  ...OAUTH_ROUTES,
  ...PHONE_ROUTES,
];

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
