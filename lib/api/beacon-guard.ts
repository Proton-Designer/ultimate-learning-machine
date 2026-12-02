import { NextResponse, type NextRequest } from "next/server";

export type BeaconRefusal = NextResponse<{ ok: false; message: string }>;

const refuse = (message: string, status: number): BeaconRefusal => NextResponse.json({ ok: false as const, message }, { status });

/** The answer for a caller with no session. Each route checks the session ITSELF (getAuthedUser) and sends this when there is none. */
export const notSignedIn = (): BeaconRefusal => refuse("Not signed in.", 401);

/**
 * First checks for unload-time writes (navigator.sendBeacon / fetch keepalive), which can't use Server Actions: same-origin only
 * (Origin + Sec-Fetch-Site) and the declared size. Returns the response to send, or null when the request may go on. It does NOT
 * look at who is asking: the route does that with getAuthedUser() and uses the person it gets.
 */
export function refuseUnsafeBeacon(request: NextRequest, maxBytes: number): BeaconRefusal | null {
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) return refuse("Cross-site request refused.", 403);
  // Fetch metadata is set by the browser and can't be forged by page script: refuse anything that isn't ours.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return refuse("Cross-site request refused.", 403);
  // Refuse on the declared length before reading anything; the byte count after the read still decides.
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return refuse("Request too large.", 413);
  return null;
}

/** The JSON body, read as text (sendBeacon sends text/plain to stay a "simple" request) and size-checked on the real byte count. */
export async function readBeaconJson(request: NextRequest, maxBytes: number): Promise<{ body: unknown } | BeaconRefusal> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) return refuse("Request too large.", 413);
  try {
    return { body: JSON.parse(text) };
  } catch {
    return refuse("That request isn't valid.", 400);
  }
}
