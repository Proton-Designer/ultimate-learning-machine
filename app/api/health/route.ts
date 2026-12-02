import { NextResponse } from "next/server";

/**
 * The health address: answers "the app is up" and nothing else (no version, no settings, no data, no database call).
 * It needs no sign-in on purpose; route-access.ts lists it by name and the source guard keeps this file that small.
 * Because it never touches the database it says the app is running, not that everything it depends on is.
 */
export function GET() {
  return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
