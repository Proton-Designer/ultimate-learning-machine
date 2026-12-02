import { NextResponse, type NextRequest } from "next/server";
import { readSession, withSessionCookies } from "@/lib/supabase/proxy-session";
import { classifyPath, HOME_PATH, isApiPath, isSignedOutOnly, LOGIN_PATH } from "@/lib/auth/route-access";
import { safeNextPath } from "@/lib/auth/safe-next";

/**
 * First wall for every request that is not a static file: no session, no private page, no private API.
 * - signed out + private page  -> /login (remembering a safe return path)
 * - signed out + private API   -> 401 JSON, never a redirect
 * - signed in + login/signup   -> home
 * Pages, actions and route handlers still check the session themselves (see lib/supabase/auth.ts).
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { userId, response } = await readSession(request);

  if (classifyPath(pathname) === "public") {
    if (userId && isSignedOutOnly(pathname)) {
      return withSessionCookies(NextResponse.redirect(new URL(HOME_PATH, request.url)), response);
    }
    return response;
  }

  if (userId) return response;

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
