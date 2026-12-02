import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * The only way in to the book-processing route (app/api/self-mastery/ingestion/step): the shared secret in SELF_MASTERY_INGESTION_SECRET,
 * sent as `Authorization: Bearer <secret>` by the database timer. It is NOT a session route (the timer has no signed-in person), so this
 * check is the route's whole wall, and it must run before anything else touches the database.
 *
 * - An unset or empty secret refuses EVERY call (an unconfigured route is never an open one); the answer is 503 "not_configured" (a wrong or missing secret is 401).
 * - Compared in constant time: both sides are hashed first, so neither the contents nor the LENGTH of the secret can be learned from timing.
 * - Used by nothing else: never share this secret with another route.
 */
export function secretsMatch(given: string, expected: string): boolean {
  if (expected.length === 0) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Returns a refusal response, or null when the caller sent the right secret. */
export function requireIngestionSecret(request: Request): NextResponse | null {
  const expected = process.env.SELF_MASTERY_INGESTION_SECRET ?? "";
  if (expected.length === 0) {
    console.error("[ingestion] SELF_MASTERY_INGESTION_SECRET is not set: refusing every call to the processing route");
    return NextResponse.json({ ok: false, reason: "not_configured" }, { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!secretsMatch(token, expected)) return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  return null;
}
