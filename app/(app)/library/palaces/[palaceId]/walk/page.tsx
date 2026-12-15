import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadPalace, signWalkFiles } from "@/lib/self-mastery/palaces/store";
import { houseOf } from "@/lib/self-mastery/palaces/house";
import { isPhotoStop } from "@/lib/self-mastery/palaces/photo-stops";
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
  // photo stops (any route but a house) show their photo, the same way a recorded walk shows a stop's frame
  const photoPlaces = palace.route.places.filter(isPhotoStop);
  const isVideo = palace.route.kind === "video" && palace.route.video;
  const signed = await signWalkFiles(client, user.id, [isVideo ? palace.route.video!.path : null, ...photoPlaces.map((p) => p.stillPath ?? null)]);
  const photoOf = new Map(photoPlaces.flatMap((p) => (p.stillPath && signed[p.stillPath] ? [[p.id, signed[p.stillPath]!] as const] : [])));
  // a recorded walk always shows its video; its stops are the route's places, by position (a photo stop keeps the video where the last stop left it)
  let video: { src: string; times: number[] } | undefined;
  if (isVideo) {
    const src = signed[palace.route.video!.path];
    const byPosition = [...palace.route.places].sort((a, b) => a.position - b.position);
    let last = 0;
    if (src) video = { src, times: byPosition.map((p) => (p.atMs == null ? last : (last = p.atMs))) };
  }
  const photo = (placeId: string) => (photoOf.has(placeId) ? { photo: photoOf.get(placeId)! } : {});
  const house = view === "3d" && palace.route.kind === "house" ? (houseOf(palace.route.sceneVersion) ?? undefined) : undefined;
  const stops = palace.placed.flatMap(({ place, spot }) => (spot ? [{ position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image, ...photo(place.id) }] : []));
  if (mode === "recall") {
    const recall = palace.placed.flatMap(({ place, spot }) => (spot ? [{ spotId: spot.id, position: place.position, place: place.name, item: spot.item, detail: spot.detail, image: spot.image, ...photo(place.id) }] : []));
    return <RecallPlayer palaceId={palace.id} title={palace.title} direction={dir === "backward" ? "backward" : "forward"} stops={recall} house={house} video={video} />;
  }
  return <WalkPlayer palaceId={palace.id} title={palace.title} stops={stops} house={house} video={video} />;
}
