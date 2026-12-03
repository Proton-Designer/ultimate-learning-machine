import { NextResponse } from "next/server";
import { UNAVAILABLE_BODY, UNAVAILABLE_TITLE } from "@/lib/supabase/availability";

/** Escapes the apostrophe the page text carries, so the fixed text is safe inside HTML. */
const html = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const HEADERS = { "Cache-Control": "no-store", "Retry-After": "5" } as const;

/**
 * What a private PAGE gets while the auth service or the database cannot be reached: a plain page, status 503, with
 * no private content, no sign-in form and no session change. Self-contained (the proxy cannot render the app's own pages and must
 * not depend on anything that may be down). "Try again" is a link to the same address (an empty href reloads the current URL); the
 * address and query are never copied into the page, and no error text from the failure is shown.
 */
export function unavailablePage(): NextResponse {
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${html(UNAVAILABLE_TITLE)}</title>
<style>
html{color-scheme:dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0b0d;color:#ededed;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:26rem;padding:1.5rem}
h1{font-size:1.15rem;margin:0 0 .5rem}
p{margin:0 0 1.25rem;color:#a3a3a8}
a{display:inline-block;padding:.65rem 1.1rem;min-height:44px;box-sizing:border-box;border-radius:.5rem;background:#ededed;color:#0b0b0d;text-decoration:none;font-weight:600}
</style></head>
<body><main role="alert"><h1>${html(UNAVAILABLE_TITLE)}</h1><p>${html(UNAVAILABLE_BODY)}</p><a href="">Try again</a></main></body></html>`;
  return new NextResponse(body, { status: 503, headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}

/** What a private API gets in the same situation: 503 (not 401: the caller is not being told they are signed out) and no data. */
export function unavailableJson(): NextResponse {
  return NextResponse.json({ error: "unavailable" }, { status: 503, headers: HEADERS });
}
