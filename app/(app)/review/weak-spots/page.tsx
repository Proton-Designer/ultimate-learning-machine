import { getProfile, requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadWeakSpots, type WeakSpot } from "@/lib/self-mastery/weak-spots/store";
import { WeakSpotsFailed, WeakSpotsView } from "@/components/self-mastery/weak-spots-view";

export const metadata = { title: "Weak spots · ULM" };

/** The person's weak spots, worked out from their saved answers when the page is opened. A failed read is said as a failure, never as "none". */
export default async function WeakSpotsPage() {
  const user = await requirePageUser();
  let spots: WeakSpot[];
  try {
    const profile = await getProfile();
    spots = await loadWeakSpots(await createClient(), user.id, profile?.timezone ?? "UTC");
  } catch {
    return <WeakSpotsFailed />;
  }
  return <WeakSpotsView spots={spots} />;
}
