import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadPalace } from "@/lib/self-mastery/palaces/store";
import { WalkPlayer } from "@/components/palaces/walk-player";
import { RecallPlayer } from "@/components/palaces/recall-player";

export const metadata = { title: "Walk · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Walks one of the person's palaces: to learn it, or (`?mode=recall`, `&dir=backward`) to recall it. Only places that hold an item, in route order. */
export default async function WalkPage({ params, searchParams }: { params: Promise<{ palaceId: string }>; searchParams: Promise<{ mode?: string | string[]; dir?: string | string[] }> }) {
  const { palaceId } = await params;
  const { mode, dir } = await searchParams;
  if (!UUID.test(palaceId)) notFound();
  const user = await requirePageUser();
  const palace = await loadPalace(await createClient(), user.id, palaceId);
  if (!palace) notFound();
  const stops = palace.placed.flatMap(({ place, spot }) => (spot ? [{ position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image }] : []));
  if (mode === "recall") {
    const recall = palace.placed.flatMap(({ place, spot }) => (spot ? [{ spotId: spot.id, position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image }] : []));
    return <RecallPlayer palaceId={palace.id} title={palace.title} direction={dir === "backward" ? "backward" : "forward"} stops={recall} />;
  }
  return <WalkPlayer palaceId={palace.id} title={palace.title} stops={stops} />;
}
