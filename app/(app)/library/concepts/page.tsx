import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchConceptMap } from "@/lib/self-mastery/concepts/fetch-concepts";
import { ConceptMapView } from "@/components/self-mastery/concept-map";

export const metadata = { title: "Concept map · ULM" };
/** "Find matching ideas" makes several AI requests in one action; the run itself stops starting new ones after 25 s. */
export const maxDuration = 60;

/** The concept map: every idea from the person's books in one list, shared ideas once. Reading only; opening it makes no AI call. */
export default async function ConceptsPage() {
  const user = await requirePageUser();
  const map = await fetchConceptMap(await createClient(), user.id);
  return <ConceptMapView map={map} />;
}
