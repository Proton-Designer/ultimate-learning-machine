import { getProfile, requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchConceptMap } from "@/lib/self-mastery/concepts/fetch-concepts";
import { ConceptMapView } from "@/components/self-mastery/concept-map";
import type { SkillState } from "@/components/self-mastery/skill-tree";
import { parseStepKey } from "@/lib/self-mastery/skill/concept-steps";
import { loadProgress } from "@/lib/self-mastery/skill/load";
import { loadMapComparisons } from "@/lib/self-mastery/compare/for-map";
import { loadMapPairs } from "@/lib/self-mastery/pairs/for-map";

export const metadata = { title: "Concept map · ULM" };
/** "Find matching ideas" makes several AI requests in one action; the run itself stops starting new ones after 25 s. Comparing books and looking for disagreement wait for one request, 45 s at most. */
export const maxDuration = 60;

/** The concept map: every idea from the person's books in one list, shared ideas once, each with how far it has come. Reading only; opening it makes no AI call. */
export default async function ConceptsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const user = await requirePageUser();
  const params = (await searchParams) ?? {};
  const client = await createClient();
  const map = await fetchConceptMap(client, user.id);
  const lessonIds = map.concepts.flatMap((c) => c.sources.map((s) => s.lessonId));
  // a failed read of the progress must not take the map down, and must not read as "nothing yet"
  const skill: SkillState = await loadProgress(client, user.id, lessonIds, new Date()).then(
    (byLesson): SkillState => ({ status: "ok", byLesson }),
    (): SkillState => ({ status: "failed" }),
  );
  // only a shared idea can be compared: with none, nothing is read
  const timezone = async () => (await getProfile().catch(() => null))?.timezone ?? "UTC";
  const comparisons = map.concepts.some((c) => c.bookCount > 1) ? await loadMapComparisons(client, user.id, map.concepts, await timezone()) : null;
  // a pair needs two books: with one, nothing is read
  const pairs = map.bookCount > 1 ? await loadMapPairs(client, user.id, map.concepts, await timezone()) : null;
  return <ConceptMapView map={map} skill={skill} filter={parseStepKey(params.step)} comparisons={comparisons} pairs={pairs} />;
}
