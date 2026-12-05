import { getProfile, requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadWeakSpots, type WeakSpot } from "@/lib/self-mastery/weak-spots/store";
import { WeakSpotsFailed, WeakSpotsView } from "@/components/self-mastery/weak-spots-view";
import { listMissedPlaces } from "@/lib/self-mastery/palaces/store";

export const metadata = { title: "Weak spots · ULM" };

/** The person's weak spots, worked out from their saved answers when the page is opened. A failed read is said as a failure, never as "none". */
export default async function WeakSpotsPage() {
  const user = await requirePageUser();
  const client = await createClient();
  // palace places are a separate part: if they can't be read, the ideas still show and the part says so
  const missed = await listMissedPlaces(client, user.id).catch(() => null);
  let spots: WeakSpot[];
  try {
    const profile = await getProfile();
    spots = await loadWeakSpots(client, user.id, profile?.timezone ?? "UTC");
  } catch {
    return <WeakSpotsFailed missed={missed} />;
  }
  return <WeakSpotsView spots={spots} missed={missed} />;
}
