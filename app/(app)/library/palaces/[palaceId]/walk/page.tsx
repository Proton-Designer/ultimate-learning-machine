import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadPalace } from "@/lib/self-mastery/palaces/store";
import { WalkPlayer } from "@/components/palaces/walk-player";

export const metadata = { title: "Walk · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Walks one of the person's palaces to learn it: the places that hold an item, in route order. */
export default async function WalkPage({ params }: { params: Promise<{ palaceId: string }> }) {
  const { palaceId } = await params;
  if (!UUID.test(palaceId)) notFound();
  const user = await requirePageUser();
  const palace = await loadPalace(await createClient(), user.id, palaceId);
  if (!palace) notFound();
  const stops = palace.placed.flatMap(({ place, spot }) => (spot ? [{ position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image }] : []));
  return <WalkPlayer palaceId={palace.id} title={palace.title} stops={stops} />;
}
