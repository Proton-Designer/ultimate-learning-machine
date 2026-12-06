import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadPalace, signWalkFiles } from "@/lib/self-mastery/palaces/store";
import { houseOf } from "@/lib/self-mastery/palaces/house";
import { WalkPlayer } from "@/components/palaces/walk-player";
import { RecallPlayer } from "@/components/palaces/recall-player";

export const metadata = { title: "Walk · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Walks one of the person's palaces: to learn it, or (`?mode=recall`, `&dir=backward`) to recall it. Only places that hold an item, in route order.
 * `&view=3d` on a palace on the ULM House shows the house in place of the plain place card.
 */
export default async function WalkPage({
  params,
  searchParams,
}: {
  params: Promise<{ palaceId: string }>;
  searchParams: Promise<{ mode?: string | string[]; dir?: string | string[]; view?: string | string[] }>;
}) {
  const { palaceId } = await params;
  const { mode, dir, view } = await searchParams;
  if (!UUID.test(palaceId)) notFound();
  const user = await requirePageUser();
  const client = await createClient();
  const palace = await loadPalace(client, user.id, palaceId);
  if (!palace) notFound();
  // a recorded walk always shows its video; its stops are the route's places, by position
  let video: { src: string; times: number[] } | undefined;
  if (palace.route.kind === "video" && palace.route.video) {
    const src = (await signWalkFiles(client, user.id, [palace.route.video.path]))[palace.route.video.path];
    const byPosition = [...palace.route.places].sort((a, b) => a.position - b.position);
    if (src) video = { src, times: byPosition.map((p) => p.atMs ?? 0) };
  }
  const house = view === "3d" && palace.route.kind === "house" ? (houseOf(palace.route.sceneVersion) ?? undefined) : undefined;
  const stops = palace.placed.flatMap(({ place, spot }) => (spot ? [{ position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image }] : []));
  if (mode === "recall") {
    const recall = palace.placed.flatMap(({ place, spot }) => (spot ? [{ spotId: spot.id, position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image }] : []));
    return <RecallPlayer palaceId={palace.id} title={palace.title} direction={dir === "backward" ? "backward" : "forward"} stops={recall} house={house} video={video} />;
  }
  return <WalkPlayer palaceId={palace.id} title={palace.title} stops={stops} house={house} video={video} />;
}
