import { NextResponse, type NextRequest } from "next/server";
import { readSession, withSessionCookies } from "@/lib/supabase/proxy-session";
import { classifyPath, HOME_PATH, isApiPath, isSignedOutOnly, LOGIN_PATH } from "@/lib/auth/route-access";
import { safeNextPath } from "@/lib/auth/safe-next";
import { unavailableJson, unavailablePage } from "@/lib/auth/unavailable-response";

/**
 * First wall for every request that is not a static file: no session, no private page, no private API.
 * - signed out + private page  -> /login (remembering a safe return path)
 * - signed out + private API   -> 401 JSON, never a redirect
 * - signed in + login/signup   -> home
 * - the auth service cannot be reached (neither signed in nor signed out is known) + private path -> 503, closed: a plain
 *   "can't be reached" page, or 503 JSON for an API. Never the sign-in page (the person may well be signed in) and never the content.
 * Pages, actions and route handlers still check the session themselves (see lib/supabase/auth.ts).
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { userId, unavailable, response } = await readSession(request);

  if (classifyPath(pathname) === "public") {
    if (userId && isSignedOutOnly(pathname)) {
      return withSessionCookies(NextResponse.redirect(new URL(HOME_PATH, request.url)), response);
    }
    return response;
  }

  if (userId) return response;

  // Cookies refreshed a moment before the failure ride along: the old refresh token is spent, and a browser that kept it would be signed out later.
  if (unavailable) return withSessionCookies(isApiPath(pathname) ? unavailableJson() : unavailablePage(), response);

  if (isApiPath(pathname)) {
    return withSessionCookies(NextResponse.json({ error: "unauthorized" }, { status: 401 }), response);
  }

  const login = new URL(LOGIN_PATH, request.url);
  const next = safeNextPath(`${pathname}${search}`);
  if (next) login.searchParams.set("next", next);
  return withSessionCookies(NextResponse.redirect(login), response);
}

export const config = {
  matcher: [
    // Everything except Next's own static files, common image/metadata files and the service worker script. /sw.js is skipped by its
    // EXACT path ("sw.js" up to the end): a signed-out browser must be able to check it for a new version (a redirect to /login counts as
    // a failed update), the file holds no secret, and /sw.js/x or /other/sw.js stay behind the proxy.
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|sw\\.js$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
