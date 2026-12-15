import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadRoute, signWalkFiles } from "@/lib/self-mastery/palaces/store";
import { keyOfVideoPath } from "@/lib/self-mastery/palaces/video-stops";
import { RoutePage } from "@/components/palaces/route-page";
import { houseOf } from "@/lib/self-mastery/palaces/house";
import { isPhotoStop } from "@/lib/self-mastery/palaces/photo-stops";

export const metadata = { title: "Route · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One of the person's routes, to change. Anything that is not their route is a 404. */
export default async function EditRoutePage({ params }: { params: Promise<{ routeId: string }> }) {
  const { routeId } = await params;
  if (!UUID.test(routeId)) notFound();
  const user = await requirePageUser();
  const client = await createClient();
  const route = await loadRoute(client, user.id, routeId);
  if (!route) notFound();
  if (route.kind === "video" && route.video) {
    const key = keyOfVideoPath(user.id, route.video.path);
    const signed = await signWalkFiles(client, user.id, [route.video.path, ...route.places.map((p) => p.stillPath ?? null)]);
    const src = signed[route.video.path];
    if (key && src) {
      return (
        <RoutePage
          video={{
            id: route.id,
            name: route.name,
            userId: user.id,
            key,
            src,
            durationMs: route.video.ms,
            stops: route.places.map((p) => ({ key: p.id, id: p.id, name: p.name, atMs: p.atMs ?? 0, frame: (p.stillPath && signed[p.stillPath]) || "", ...(isPhotoStop(p) ? { photo: true } : {}) })),
          }}
        />
      );
    }
  }
  if (route.kind === "house") {
    const house = houseOf(route.sceneVersion);
    const roomOf = (i: number) => (house ? (house.rooms.find((r) => r.key === house.places[i]?.room)?.name ?? "") : "");
    return <RoutePage house={{ id: route.id, name: route.name, learnedAt: route.learnedAt, places: route.places.map((p, i) => ({ name: p.name, room: roomOf(i) })) }} />;
  }
  // the person's own typed routes (and the Body and Car lists they copied) take photo stops too
  const photos = await signWalkFiles(client, user.id, route.places.filter(isPhotoStop).map((p) => p.stillPath ?? null));
  return (
    <RoutePage
      userId={user.id}
      route={{ id: route.id, name: route.name, places: route.places.map((p) => ({ id: p.id, name: p.name, ...(isPhotoStop(p) ? { photo: (p.stillPath && photos[p.stillPath]) || "" } : {}) })) }}
    />
  );
}
