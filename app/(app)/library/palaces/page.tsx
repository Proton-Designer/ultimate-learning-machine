import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { listPalaces, listRoutes } from "@/lib/self-mastery/palaces/store";
import { PalacesView } from "@/components/palaces/palaces-view";

export const metadata = { title: "Memory palaces · ULM" };

/** The person's routes and palaces. Reading only. */
export default async function PalacesPage() {
  const user = await requirePageUser();
  const client = await createClient();
  const [routes, palaces] = await Promise.all([listRoutes(client, user.id), listPalaces(client, user.id)]);
  return <PalacesView routes={routes} palaces={palaces} />;
}
