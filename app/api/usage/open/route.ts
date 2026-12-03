import { NextResponse, type NextRequest } from "next/server";
import { notSignedIn, readBeaconJson, refuseUnsafeBeacon } from "@/lib/api/beacon-guard";
import { getAuthedUser, getProfile } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { countOpen } from "@/lib/usage/store";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256;

/** Counts that a page of a feature was opened. In the background: no page waits for it, and a failure is said to nobody. */
export async function POST(request: NextRequest) {
  const refused = refuseUnsafeBeacon(request, MAX_BODY_BYTES);
  if (refused) return refused;
  const user = await getAuthedUser();
  if (!user) return notSignedIn();
  const guarded = await readBeaconJson(request, MAX_BODY_BYTES);
  if (guarded instanceof NextResponse) return guarded;
  const profile = await getProfile();
  const result = await countOpen(await createClient(), (profile as { timezone?: string } | null)?.timezone || "UTC", guarded.body, new Date());
  return NextResponse.json({ ok: result.ok }, { status: result.ok ? 200 : result.bad ? 400 : 500 });
}
