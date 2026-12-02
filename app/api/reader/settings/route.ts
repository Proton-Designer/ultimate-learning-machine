import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser } from "@/lib/supabase/auth";
import { notSignedIn, readBeaconJson, refuseUnsafeBeacon } from "@/lib/api/beacon-guard";
import { updateReaderSettingsCore } from "@/lib/reader/server/core";

export const dynamic = "force-dynamic";

/** A settings patch is a few small fields (the voice id is the longest). */
const MAX_BODY_BYTES = 2048;

/** Reader-settings write for the unload path (a change made in the last moments before the tab closes). */
export async function POST(request: NextRequest) {
  const refused = refuseUnsafeBeacon(request, MAX_BODY_BYTES);
  if (refused) return refused;
  const user = await getAuthedUser();
  if (!user) return notSignedIn();
  const guarded = await readBeaconJson(request, MAX_BODY_BYTES);
  if (guarded instanceof NextResponse) return guarded;
  const result = await updateReaderSettingsCore(await createClient(), user.id, guarded.body);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
