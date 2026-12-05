import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadRoute } from "@/lib/self-mastery/palaces/store";
import { RoutePage } from "@/components/palaces/route-page";
import { houseOf } from "@/lib/self-mastery/palaces/house";

export const metadata = { title: "Route · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One of the person's routes, to change. Anything that is not their route is a 404. */
export default async function EditRoutePage({ params }: { params: Promise<{ routeId: string }> }) {
  const { routeId } = await params;
  if (!UUID.test(routeId)) notFound();
  const user = await requirePageUser();
  const route = await loadRoute(await createClient(), user.id, routeId);
  if (!route) notFound();
  if (route.kind === "house") {
    const house = houseOf(route.sceneVersion);
    const roomOf = (i: number) => (house ? (house.rooms.find((r) => r.key === house.places[i]?.room)?.name ?? "") : "");
    return <RoutePage house={{ id: route.id, name: route.name, learnedAt: route.learnedAt, places: route.places.map((p, i) => ({ name: p.name, room: roomOf(i) })) }} />;
  }
  return <RoutePage route={{ id: route.id, name: route.name, places: route.places.map((p) => ({ id: p.id, name: p.name })) }} />;
}
