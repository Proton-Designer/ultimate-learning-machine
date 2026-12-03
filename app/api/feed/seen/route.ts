import { NextResponse, type NextRequest } from "next/server";
import { notSignedIn, readBeaconJson, refuseUnsafeBeacon } from "@/lib/api/beacon-guard";
import { saveSeen } from "@/lib/self-mastery/feed/seen-store";
import { getAuthedUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** At most fifty ids. */
const MAX_BODY_BYTES = 4096;

/** The feed notes an idea moved on from, in the background: not a Server Action, so it never waits in line before one the person is waiting for. */
export async function POST(request: NextRequest) {
  const refused = refuseUnsafeBeacon(request, MAX_BODY_BYTES);
  if (refused) return refused;
  const user = await getAuthedUser();
  if (!user) return notSignedIn();
  const guarded = await readBeaconJson(request, MAX_BODY_BYTES);
  if (guarded instanceof NextResponse) return guarded;
  const result = await saveSeen(await createClient(), guarded.body);
  return NextResponse.json({ ok: result.ok }, { status: result.ok ? 200 : result.bad ? 400 : 500 });
}
