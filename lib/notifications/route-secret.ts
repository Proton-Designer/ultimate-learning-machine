import { NextResponse } from "next/server";
import { secretsMatch } from "@/lib/self-mastery/ingestion/route-secret";

/**
 * The only way in to the timer route (app/api/notifications/due): the shared secret in CRON_SECRET, sent as `Authorization: Bearer <secret>` by
 * the database timer. It has no signed-in person, so this check is the route's whole wall and must run before anything touches the database.
 * An unset or empty secret refuses EVERY call (503, never an open route); a wrong or missing one is 401. Compared in constant time.
 * This secret belongs to this route family only: it is not the book-processing secret and must never be the same value.
 */
export function requireCronSecret(request: Request): NextResponse | null {
  const expected = process.env.CRON_SECRET ?? "";
  if (expected.length === 0) {
    console.error("[notifications] CRON_SECRET is not set: refusing every call to the timer route");
    return NextResponse.json({ ok: false, reason: "not_configured" }, { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!secretsMatch(token, expected)) return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  return null;
}
